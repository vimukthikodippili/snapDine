'use client';

import { X } from 'lucide-react';
import * as React from 'react';
import { cn } from '../lib/utils';
import { Input } from './input';

// --- TagInput -------------------------------------------------------------------

export interface TagInputProps {
  id?: string;
  value: string[];
  onChange: (tags: string[]) => void;
  max?: number;
  maxLength?: number;
  placeholder?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}

// Chips you add with Enter/comma and remove with ✕ or Backspace.
export function TagInput({
  id,
  value,
  onChange,
  max = 10,
  maxLength = 30,
  placeholder = 'Type and press Enter',
  ...aria
}: TagInputProps) {
  const [draft, setDraft] = React.useState('');

  const add = (raw: string) => {
    const tag = raw.trim().toLowerCase().slice(0, maxLength);
    if (!tag || value.includes(tag) || value.length >= max) return;
    onChange([...value, tag]);
  };

  return (
    <div
      className={cn(
        'flex min-h-11 w-full flex-wrap items-center gap-1.5 rounded-lg border border-input bg-background px-2 py-1.5 shadow-sm',
        'focus-within:border-transparent focus-within:ring-2 focus-within:ring-ring',
        aria['aria-invalid'] && 'border-destructive',
      )}
    >
      {value.map((tag) => (
        <span
          key={tag}
          className="inline-flex items-center gap-1 rounded-full bg-secondary py-1 pl-3 pr-1 text-sm font-medium capitalize"
        >
          {tag}
          <button
            type="button"
            onClick={() => onChange(value.filter((t) => t !== tag))}
            className="rounded-full p-0.5 text-muted-foreground hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={`Remove ${tag}`}
          >
            <X className="size-3.5" />
          </button>
        </span>
      ))}
      <input
        id={id}
        value={draft}
        disabled={value.length >= max}
        placeholder={value.length >= max ? `Up to ${max} tags` : placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            add(draft);
            setDraft('');
          } else if (e.key === 'Backspace' && !draft && value.length) {
            onChange(value.slice(0, -1));
          }
        }}
        onBlur={() => {
          add(draft);
          setDraft('');
        }}
        className="min-w-24 flex-1 bg-transparent px-1.5 py-1 text-base outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed sm:text-sm"
        {...aria}
      />
    </div>
  );
}

// --- PriceInput ------------------------------------------------------------------

export interface PriceInputProps
  extends Omit<React.ComponentProps<'input'>, 'value' | 'onChange' | 'type'> {
  value: string;
  onChange: (value: string) => void;
  currency?: string;
  locale?: string;
}

function currencySymbol(currency: string, locale: string) {
  return (
    new Intl.NumberFormat(locale, { style: 'currency', currency })
      .formatToParts(0)
      .find((p) => p.type === 'currency')?.value ?? currency
  );
}

// Money as a decimal *string*: only digits and one dot with ≤2 decimals can
// be typed; on blur it's normalised to 2 places ("249.5" → "249.50").
export const PriceInput = React.forwardRef<HTMLInputElement, PriceInputProps>(
  ({ value, onChange, onBlur, currency = 'INR', locale = 'en-IN', className, ...props }, ref) => {
    const symbol = React.useMemo(() => currencySymbol(currency, locale), [currency, locale]);
    return (
      <div className="relative">
        <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-medium text-muted-foreground">
          {symbol}
        </span>
        <Input
          ref={ref}
          inputMode="decimal"
          autoComplete="off"
          value={value}
          onChange={(e) => {
            const next = e.target.value.replace(/,/g, '');
            if (next === '' || /^\d{0,7}(\.\d{0,2})?$/.test(next)) onChange(next);
          }}
          onBlur={(e) => {
            if (value && !Number.isNaN(Number(value))) onChange(Number(value).toFixed(2));
            onBlur?.(e);
          }}
          className={cn('tabular-nums', symbol.length > 1 ? 'pl-12' : 'pl-8', className)}
          {...props}
        />
      </div>
    );
  },
);
PriceInput.displayName = 'PriceInput';

export function formatMoney(amount: string | number, currency = 'INR', locale = 'en-IN') {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(Number(amount));
}
