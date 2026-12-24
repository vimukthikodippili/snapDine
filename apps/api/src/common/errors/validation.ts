import { HttpStatus, ValidationError } from '@nestjs/common';
import { ApiErrorDetail, ErrorCode } from '@snapdine/types';
import { AppException } from './app.exception';

// Flattens class-validator's nested ValidationError tree into one detail per
// failing field, using dotted paths for nested DTOs (e.g. `items.0.quantity`)
// so the frontend can attach each message to the right form field.
export function flattenValidationErrors(
  errors: ValidationError[],
  parentPath = '',
): ApiErrorDetail[] {
  return errors.flatMap((error) => {
    const field = parentPath
      ? `${parentPath}.${error.property}`
      : error.property;
    const own: ApiErrorDetail[] = Object.values(error.constraints ?? {}).map(
      (message) => ({ field, message }),
    );
    const nested = error.children?.length
      ? flattenValidationErrors(error.children, field)
      : [];
    return [...own, ...nested];
  });
}

// Plugged into ValidationPipe so DTO failures use the same envelope and
// code as every other error instead of Nest's default `message: string[]`.
export function validationExceptionFactory(errors: ValidationError[]) {
  return new AppException(
    ErrorCode.VALIDATION_FAILED,
    'Some fields are invalid',
    HttpStatus.BAD_REQUEST,
    flattenValidationErrors(errors),
  );
}
