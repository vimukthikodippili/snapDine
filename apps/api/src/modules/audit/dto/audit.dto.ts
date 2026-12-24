import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  AUDIT_LIMITS,
  AUDIT_SAVED_VIEWS,
  AuditCategory,
  AuditOutcome,
  AuditSeverity,
  type AuditSavedViewKey,
} from '@snapdine/types';

/** "a,b" or ?x=a&x=b → ["a","b"] */
const toList = ({ value }: { value: unknown }) =>
  value === undefined || value === ''
    ? undefined
    : (Array.isArray(value) ? value : String(value).split(','))
        .map((v) => String(v).trim())
        .filter(Boolean);

const toBool = ({ value }: { value: unknown }) =>
  value === true || value === 'true' || value === '1';

export class AuditQueryDto {
  @IsOptional()
  @IsISO8601()
  from?: string;

  @IsOptional()
  @IsISO8601()
  to?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  actorId?: string;

  @IsOptional()
  @Transform(toList)
  @IsArray()
  @IsEnum(AuditCategory, { each: true })
  category?: AuditCategory[];

  @IsOptional()
  @Transform(toList)
  @IsArray()
  @IsEnum(AuditSeverity, { each: true })
  severity?: AuditSeverity[];

  @IsOptional()
  @Transform(toList)
  @IsArray()
  @IsEnum(AuditOutcome, { each: true })
  outcome?: AuditOutcome[];

  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Matches(/^[A-Za-z]+$/)
  entityType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  entityId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsIn(Object.keys(AUDIT_SAVED_VIEWS))
  view?: AuditSavedViewKey;

  /** Include the technical request-level rows of successful requests. */
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  requests?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  cursor?: string;

  /** Automatic refresh of the live view: not logged as a fresh "viewed" event. */
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  live?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(AUDIT_LIMITS.pageMax)
  limit?: number;
}

export class AuditExportQueryDto extends AuditQueryDto {
  @IsOptional()
  @IsIn(['csv', 'pdf'])
  format?: 'csv' | 'pdf';
}

export class AuditVerifyDto {
  @IsOptional()
  @IsISO8601()
  from?: string;

  @IsOptional()
  @IsISO8601()
  to?: string;
}

export class AuditAccessDto {
  @IsString()
  @MinLength(10, {
    message: 'Say why you need to open this log (at least 10 characters).',
  })
  @MaxLength(AUDIT_LIMITS.reasonMaxLength)
  reason!: string;
}

class ThresholdsDto {
  @IsOptional() @IsNumber() @Min(0) @Max(10_000_000) refundAmount?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10_000) discountsPerDay?: number;
  @IsOptional() @IsNumber() @Min(1) @Max(1000) priceChangePct?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(10_000_000) shiftVariance?: number;
  @IsOptional() @IsInt() @Min(2) @Max(100) failedLogins?: number;
  @IsOptional() @IsInt() @Min(2) @Max(1000) bulkDeleteCount?: number;
  @IsOptional() @IsInt() @Min(2) @Max(100) deniedAttempts?: number;
}

export class UpdateAuditSettingsDto {
  @IsOptional()
  @IsArray()
  @IsEnum(AuditCategory, { each: true })
  managerCategories?: AuditCategory[];

  @IsOptional()
  @IsBoolean()
  alertsEnabled?: boolean;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsEmail()
  alertEmail?: string | null;

  @IsOptional()
  @IsArray()
  @IsIn(['IN_APP', 'EMAIL', 'PUSH'], { each: true })
  alertChannels?: Array<'IN_APP' | 'EMAIL' | 'PUSH'>;

  @IsOptional()
  @ValidateNested()
  @Type(() => ThresholdsDto)
  thresholds?: ThresholdsDto;

  /** Route prefixes such as "/admin/reports" whose GETs are logged too. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @Matches(/^\/[a-z0-9/_:-]{1,120}$/, {
    each: true,
    message: 'Use a route like /admin/reports.',
  })
  extraLoggedReads?: string[];
}
