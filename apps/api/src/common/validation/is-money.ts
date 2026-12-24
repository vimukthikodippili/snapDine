import { ValidateBy, ValidationOptions } from 'class-validator';

const MONEY = /^\d{1,7}(\.\d{1,2})?$/;

// A positive amount as a decimal *string* ("249", "249.5", "249.50"), at most
// 2 decimal places and `max`. Strings, not numbers, so values are never
// rounded through a JS float on the way to the Decimal column.
export function IsMoney(
  { max = 1_000_000 }: { max?: number } = {},
  options?: ValidationOptions,
) {
  return ValidateBy(
    {
      name: 'isMoney',
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' &&
          MONEY.test(value) &&
          Number(value) > 0 &&
          Number(value) <= max,
        defaultMessage: (args) =>
          `${args?.property ?? 'price'} must be a positive amount up to ${max.toLocaleString('en')} with at most 2 decimals`,
      },
    },
    options,
  );
}

const AMOUNT = /^\d{1,7}(\.\d{1,2})?$/;

// Like IsMoney but zero is allowed (an opening float or a cash count of ₹0).
export function IsAmount(
  { max = 1_000_000 }: { max?: number } = {},
  options?: ValidationOptions,
) {
  return ValidateBy(
    {
      name: 'isAmount',
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' &&
          AMOUNT.test(value) &&
          Number(value) <= max,
        defaultMessage: (args) =>
          `${args?.property ?? 'amount'} must be an amount from 0 to ${max.toLocaleString('en')} with at most 2 decimals`,
      },
    },
    options,
  );
}
