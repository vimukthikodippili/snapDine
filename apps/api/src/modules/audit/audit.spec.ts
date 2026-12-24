import { Prisma } from '@prisma/client';
import { AuditCategory, AuditSeverity } from '@snapdine/types';
import { decodeCursor, encodeCursor, toTsQuery } from './audit-query.service';
import { diffFields, normalize, omit, pctChange } from './lib/diff';
import {
  CHANGED,
  isSecretKey,
  redact,
  redactForStorage,
  REDACTED,
} from './lib/redact';
import { orderRef } from './lib/refs';
import {
  categoryForRoute,
  fallbackAction,
  isIgnoredRoute,
} from './lib/route-category';
import {
  ACTION_SEVERITY,
  AUDIT_TEMPLATES,
  defaultSeverity,
  summarize,
} from './lib/summaries';
import { TRACKED_MODELS } from './lib/tracked-models';
import { ulid, ULID_PATTERN, ulidTime } from './lib/ulid';

// The same rule as the audit_log CHECK constraint in the migration.
const ACTION_FORMAT = /^[a-z0-9_]+(\.[a-z0-9_]+)+$/;

describe('redact', () => {
  it.each([
    'password',
    'newPassword',
    'password_hash',
    'pinHash',
    'managerPin',
    'refreshToken',
    'access_token',
    'clientSecret',
    'apiKey',
    'x-api-key',
    'authorization',
    'razorpay_signature',
    'cardNumber',
    'cvv',
    'otp',
  ])('treats %s as secret', (key) => expect(isSecretKey(key)).toBe(true));

  it.each([
    'name',
    'price',
    'shipping',
    'pinned',
    'pickupToken',
    'opinion',
    'spinach',
  ])('keeps %s readable', (key) => expect(isSecretKey(key)).toBe(false));

  it('replaces secrets at any depth, keeping empty values as they are', () => {
    const out = redact({
      email: 'a@b.test',
      password: 'password123',
      profile: { pin: '2468', tags: [{ token: 'abc' }] },
      emptySecret: '',
    });
    expect(out).toEqual({
      email: 'a@b.test',
      password: REDACTED,
      profile: { pin: REDACTED, tags: [{ token: REDACTED }] },
      emptySecret: '',
    });
    expect(JSON.stringify(out)).not.toMatch(/password123|2468|abc/);
  });

  it('survives cycles, buffers, Decimals and dates', () => {
    const loop: Record<string, unknown> = { a: 1 };
    loop.self = loop;
    const at = new Date('2026-12-24T10:00:00.000Z');
    expect(
      redact({
        loop,
        file: Buffer.from('xyz'),
        price: new Prisma.Decimal('9.50'),
        at,
      }),
    ).toEqual({
      loop: { a: 1, self: '[circular]' },
      file: '[binary 3 bytes]',
      price: '9.5',
      at: at.toISOString(),
    });
  });

  it('caps the stored body and flags it as truncated', () => {
    const big = { note: 'x'.repeat(20_000) };
    const stored = redactForStorage(big, 1000);
    expect(stored.truncated).toBe(true);
    expect(typeof stored.value).toBe('string');
    expect(
      Buffer.byteLength(stored.value as string, 'utf8'),
    ).toBeLessThanOrEqual(1003);
    expect(redactForStorage({ a: 1 }, 1000)).toEqual({
      value: { a: 1 },
      truncated: false,
    });
  });
});

describe('diffFields', () => {
  it('reports only real changes', () => {
    expect(
      diffFields(
        {
          name: 'Fried Rice',
          price: new Prisma.Decimal('850.00'),
          updatedAt: 1,
        },
        { name: 'Fried Rice', price: '950', updatedAt: 2 },
        { ignore: ['updatedAt'] },
      ),
    ).toEqual({ price: { from: '850', to: '950' } });
  });

  it('treats equal amounts in different shapes as unchanged', () => {
    expect(diffFields({ price: 850 }, { price: '850.00' })).toEqual({});
    expect(normalize(new Prisma.Decimal('1.50'))).toBe('1.5');
  });

  it('ignores fields only one side selected', () => {
    expect(diffFields({ a: 1, b: 2 }, { a: 1 })).toEqual({});
  });

  it('records creation and deletion against null', () => {
    expect(diffFields(null, { name: 'Soup' })).toEqual({
      name: { from: null, to: 'Soup' },
    });
    expect(diffFields({ name: 'Soup' }, null)).toEqual({
      name: { from: 'Soup', to: null },
    });
  });

  it('never stores secret values, only that they changed', () => {
    expect(
      diffFields(
        { pinHash: 'old-hash', qrToken: 't1' },
        { pinHash: 'new-hash', qrToken: 't2' },
        { mask: ['qrToken'] },
      ),
    ).toEqual({
      pinHash: { from: CHANGED, to: CHANGED },
      qrToken: { from: CHANGED, to: CHANGED },
    });
  });

  it('works out percentage changes', () => {
    expect(pctChange('850', '950')).toBeCloseTo(11.76, 2);
    expect(pctChange(0, 10)).toBeNull();
  });

  it('omits relation keys', () => {
    expect(omit({ id: 1, _count: { a: 1 } }, '_count')).toEqual({ id: 1 });
  });
});

describe('summaries', () => {
  it('fills the template in plain words', () => {
    expect(
      summarize('menu.item.price_changed', {
        actor: 'Nimal',
        entity: 'Fried Rice',
        from: '850',
        to: '950',
      }),
    ).toBe('Nimal changed the price of Fried Rice from 850 to 950');
  });

  it('turns stored enum values into words', () => {
    expect(
      summarize('staff.role_changed', {
        actor: 'Asha',
        entity: 'Ravi',
        from: 'RESTAURANT_ADMIN',
        to: 'WAITER',
      }),
    ).toBe('Asha changed the role of Ravi from admin to waiter');
  });

  it('appends the reason and copes with missing pieces', () => {
    expect(
      summarize('pos.void', {
        actor: null,
        entity: '#ABC123',
        reason: 'Wrong item',
      }),
    ).toBe('Someone voided sale #ABC123. Reason: Wrong item');
  });

  it('names the approver only when someone else approved', () => {
    expect(
      summarize('pos.discount', {
        actor: 'Kay',
        entity: '#A1',
        detail: '30%',
        by: 'Pia',
      }),
    ).toBe('Kay gave a 30% discount on sale #A1, approved by Pia');
    expect(
      summarize('pos.discount', { actor: 'Kay', entity: '#A1', detail: '30%' }),
    ).toBe('Kay gave a 30% discount on sale #A1');
  });

  it('falls back to a readable sentence for unknown actions', () => {
    const s = summarize('widgets.thing.updated', { actor: 'Mo', entity: 'X' });
    expect(s.length).toBeGreaterThan(0);
    expect(s).toContain('Mo');
  });

  it('keeps every action valid for the database CHECK', () => {
    const actions = [
      ...Object.keys(AUDIT_TEMPLATES),
      ...Object.keys(ACTION_SEVERITY),
      ...Object.values(TRACKED_MODELS).flatMap((m) =>
        'fieldActions' in m ? m.fieldActions.map((f) => f.action) : [],
      ),
    ];
    for (const action of actions) expect(action).toMatch(ACTION_FORMAT);
  });

  it('has a template for every severity rule and semantic field action', () => {
    const missing = [
      ...Object.keys(ACTION_SEVERITY),
      ...Object.values(TRACKED_MODELS).flatMap((m) =>
        'fieldActions' in m ? m.fieldActions.map((f) => f.action) : [],
      ),
    ].filter((a) => !AUDIT_TEMPLATES[a]);
    expect(missing).toEqual([]);
  });

  it('defaults severities from the table', () => {
    expect(defaultSeverity('settings.tax_changed')).toBe(
      AuditSeverity.CRITICAL,
    );
    expect(defaultSeverity('pos.refund')).toBe(AuditSeverity.WARNING);
    expect(defaultSeverity('menu.item.created')).toBe(AuditSeverity.INFO);
  });
});

describe('ulid', () => {
  it('is well-formed and carries its time', () => {
    const at = Date.UTC(2026, 11, 24, 9, 30);
    const id = ulid(at);
    expect(id).toMatch(ULID_PATTERN);
    expect(ulidTime(id)).toBe(at);
  });

  it('sorts in creation order, even within one millisecond', () => {
    const at = Date.now();
    const ids = Array.from({ length: 500 }, () => ulid(at));
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('rejects ids that are not ULIDs', () => {
    expect(() => ulidTime('not-a-ulid-!!')).toThrow();
  });
});

describe('query helpers', () => {
  it('round-trips the keyset cursor', () => {
    const row = {
      occurredAt: new Date('2026-12-24T08:00:00.123Z'),
      id: ulid(),
    };
    expect(decodeCursor(encodeCursor(row))).toEqual({
      at: row.occurredAt,
      id: row.id,
    });
  });

  it('refuses a tampered cursor with a friendly error', () => {
    expect(() => decodeCursor('garbage')).toThrow(/no longer valid/);
  });

  it('builds a safe prefix search', () => {
    expect(toTsQuery('Fried ric')).toBe('fried:* & ric:*');
    expect(toTsQuery(`'; DROP TABLE x; --`)).toBe('drop:* & table:* & x:*');
    expect(toTsQuery('  !!  ')).toBeNull();
  });

  it('names orders briefly', () => {
    expect(orderRef('cmy1dybr0000m13zquzlhyvtx')).toBe('#LHYVTX');
  });
});

describe('route handling', () => {
  it('maps routes to categories, longest prefix first', () => {
    expect(categoryForRoute('/admin/reports/pos')).toBe(AuditCategory.POS);
    expect(categoryForRoute('/admin/reports/sales')).toBe(AuditCategory.EXPORT);
    expect(categoryForRoute('/admin/menu/items/:id')).toBe(AuditCategory.MENU);
    expect(categoryForRoute('/something-else')).toBe(AuditCategory.SYSTEM);
  });

  it('derives a valid action from controller and handler names', () => {
    expect(fallbackAction('PosOrdersController', 'refund')).toBe(
      'pos_orders.refund',
    );
    expect(fallbackAction('MenuController', 'setAvailability')).toBe(
      'menu.set_availability',
    );
    expect(fallbackAction('PosOrdersController', 'refund')).toMatch(
      ACTION_FORMAT,
    );
  });

  it('ignores probes, sockets, docs and public browsing', () => {
    expect(isIgnoredRoute('/health')).toBe(true);
    expect(isIgnoredRoute('/socket.io/')).toBe(true);
    expect(isIgnoredRoute('/public/menu/x')).toBe(true);
    expect(isIgnoredRoute('/admin/menu')).toBe(false);
  });
});
