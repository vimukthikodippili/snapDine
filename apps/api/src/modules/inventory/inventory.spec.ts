import { SoldOutDisplay, StockLevel } from '@snapdine/types';
import { publicDishState } from './inventory-menu-sync.service';
import { digestDue, localParts } from './inventory.scheduler';
import { trimQty } from './shopping-list';
import {
  D,
  isWorse,
  levelFor,
  portionsLeft,
  recipePortions,
  suggestedOrderQty,
  weightedCost,
} from './stock-math';

describe('stock levels', () => {
  it('maps a quantity onto IN_STOCK / LOW / CRITICAL / OUT (thresholds inclusive)', () => {
    expect(levelFor('9', '8', '3')).toBe(StockLevel.IN_STOCK);
    expect(levelFor('8', '8', '3')).toBe(StockLevel.LOW);
    expect(levelFor('3', '8', '3')).toBe(StockLevel.CRITICAL);
    expect(levelFor('0.001', '8', '3')).toBe(StockLevel.CRITICAL);
    expect(levelFor('0', '8', '3')).toBe(StockLevel.OUT);
    expect(levelFor('-1.5', '8', '3')).toBe(StockLevel.OUT);
    // No thresholds set: only OUT is ever flagged.
    expect(levelFor('1', '0', '0')).toBe(StockLevel.IN_STOCK);
  });

  it('only a move to a more severe level counts as worse', () => {
    expect(isWorse(StockLevel.LOW, StockLevel.IN_STOCK)).toBe(true);
    expect(isWorse(StockLevel.OUT, StockLevel.CRITICAL)).toBe(true);
    expect(isWorse(StockLevel.LOW, StockLevel.LOW)).toBe(false);
    expect(isWorse(StockLevel.LOW, StockLevel.CRITICAL)).toBe(false);
  });
});

describe('portions available', () => {
  const rice = { inventoryItemId: 'rice', qtyPerPortion: '0.2' };
  const chicken = { inventoryItemId: 'chicken', qtyPerPortion: '0.15' };

  it('is the scarcest ingredient, in whole portions', () => {
    const remaining = new Map([
      ['rice', D('1.0')],
      ['chicken', D('0.5')],
    ]);
    expect(recipePortions([rice, chicken], remaining)).toBe(3); // 0.5 / 0.15 = 3.33
  });

  it('never goes negative and treats a missing ingredient as none', () => {
    expect(recipePortions([rice], new Map([['rice', D('-0.4')]]))).toBe(0);
    expect(recipePortions([rice, chicken], new Map([['rice', D(5)]]))).toBe(0);
  });

  it('subtracts what orders waiting for the kitchen already hold', () => {
    expect(portionsLeft(3, 2)).toBe(1);
    expect(portionsLeft(3, 5)).toBe(0);
    expect(portionsLeft(null, 0)).toBe(0);
  });

  it('is exact with decimals that would drift as floats', () => {
    // 0.3 / 0.1 in floats is 2.9999999999999996 → floor 2. Decimal says 3.
    const remaining = new Map([['salt', D('0.3')]]);
    expect(
      recipePortions(
        [{ inventoryItemId: 'salt', qtyPerPortion: '0.1' }],
        remaining,
      ),
    ).toBe(3);
  });
});

describe('purchasing maths', () => {
  it('suggests topping up to the reorder-to quantity (or 2× reorder level)', () => {
    expect(
      suggestedOrderQty({
        currentQty: '3.5',
        reorderLevel: '8',
        reorderToQty: '30',
      }).toFixed(3),
    ).toBe('26.500');
    expect(
      suggestedOrderQty({
        currentQty: '-2',
        reorderLevel: '5',
        reorderToQty: null,
      }).toFixed(3),
    ).toBe('10.000');
    expect(
      suggestedOrderQty({
        currentQty: '40',
        reorderLevel: '5',
        reorderToQty: '20',
      }).toFixed(3),
    ).toBe('0.000');
  });

  it('values stock at the weighted average after a delivery at a new price', () => {
    // 10 kg @ 200 + 10 kg @ 260 → 230
    expect(weightedCost('10', '200', '10', '260').toFixed(2)).toBe('230.00');
    // Negative stock (oversold) doesn't drag the average.
    expect(weightedCost('-2', '200', '5', '260').toFixed(2)).toBe('260.00');
  });

  it('prints quantities without trailing zeros', () => {
    expect(trimQty('26.500')).toBe('26.5');
    expect(trimQty('12.000')).toBe('12');
    expect(trimQty('0.000')).toBe('0');
  });
});

describe('guest menu display', () => {
  const settings = {
    soldOutDisplay: SoldOutDisplay.SHOW,
    lowPortionsThreshold: 5,
  };
  const dish = {
    isAvailable: true,
    unavailableReason: null,
    archivedAt: null,
  };

  it('shows "Only N left" only at or below the threshold', () => {
    expect(publicDishState(dish, 3, settings).portionsLeft).toBe(3);
    expect(publicDishState(dish, 6, settings).portionsLeft).toBeNull();
    expect(publicDishState(dish, undefined, settings).portionsLeft).toBeNull();
    expect(
      publicDishState(dish, 2, { ...settings, lowPortionsThreshold: 0 })
        .portionsLeft,
    ).toBeNull();
  });

  it('greys out inventory sold-outs, hides them if asked, and always hides manual switch-offs', () => {
    const auto = {
      ...dish,
      isAvailable: false,
      unavailableReason: 'AUTO_OUT_OF_STOCK',
    };
    expect(publicDishState(auto, 0, settings)).toEqual({
      visible: true,
      soldOut: true,
      portionsLeft: null,
    });
    expect(
      publicDishState(auto, 0, {
        ...settings,
        soldOutDisplay: SoldOutDisplay.HIDE,
      }).visible,
    ).toBe(false);
    const manual = { ...dish, isAvailable: false, unavailableReason: 'MANUAL' };
    expect(publicDishState(manual, 9, settings)).toEqual({
      visible: false,
      soldOut: false,
      portionsLeft: null,
    });
  });
});

describe('daily digest timing', () => {
  const tz = 'Asia/Kolkata'; // UTC+5:30
  const hours = [0, 1, 2, 3, 4, 5, 6].map((d) => ({
    dayOfWeek: d,
    opensAt: '11:00',
    closesAt: '22:00',
    isClosed: d === 1, // closed Mondays
  }));
  // Wednesday 2026-12-23
  const at = (hhmmIst: string) => new Date(`2026-12-23T${hhmmIst}:00+05:30`);

  it('reads wall-clock time in the restaurant’s timezone', () => {
    expect(localParts(at('21:30'), tz)).toMatchObject({
      date: '2026-12-23',
      dayOfWeek: 3,
      minutes: 21 * 60 + 30,
    });
  });

  it('is due once, at or after closing time, per local day', () => {
    expect(digestDue(at('21:59'), tz, hours, null)).toBe(false);
    expect(digestDue(at('22:00'), tz, hours, null)).toBe(true);
    expect(digestDue(at('23:15'), tz, hours, at('22:00'))).toBe(false);
    expect(
      digestDue(at('22:05'), tz, hours, new Date('2026-12-22T17:00:00Z')),
    ).toBe(true);
  });

  it('skips closed days and handles closing after midnight', () => {
    const monday = new Date('2026-12-21T23:00:00+05:30');
    expect(digestDue(monday, tz, hours, null)).toBe(false);
    const lateNight = hours.map((h) => ({ ...h, closesAt: '02:00' }));
    expect(digestDue(at('23:00'), tz, lateNight, null)).toBe(false);
    expect(digestDue(at('23:59'), tz, lateNight, null)).toBe(true);
  });
});
