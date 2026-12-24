import { ValidateBy, ValidationOptions } from 'class-validator';

const PERCENT = /^\d{1,2}(\.\d{1,2})?$/;

/** A percentage as a decimal string ("0", "5", "12.5") between 0 and `max`. */
export function IsPercent(max: number, options?: ValidationOptions) {
  return ValidateBy(
    {
      name: 'isPercent',
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' &&
          PERCENT.test(value) &&
          Number(value) <= max,
        defaultMessage: (args) =>
          `${args?.property} must be a percentage between 0 and ${max} with at most 2 decimals`,
      },
    },
    options,
  );
}

/** An IANA time zone the runtime actually knows (e.g. "Asia/Kolkata"). */
export function IsTimeZone(options?: ValidationOptions) {
  return ValidateBy(
    {
      name: 'isTimeZone',
      validator: {
        validate: (value: unknown) => {
          if (typeof value !== 'string' || !value) return false;
          try {
            new Intl.DateTimeFormat('en', { timeZone: value });
            return true;
          } catch {
            return false;
          }
        },
        defaultMessage: () =>
          'timezone must be a valid IANA time zone, e.g. Asia/Kolkata',
      },
    },
    options,
  );
}
