import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  RawBodyRequest,
  Req,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import type { Request } from 'express';
import {
  BILLING_SIMULATIONS,
  BillingInterval,
  type BillingSimulation,
  JwtPayload,
  UserRole,
} from '@snapdine/types';
import {
  CurrentTenant,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { NoAudit } from '../audit/audit.decorators';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { OwnerOnlyGuard } from '../auth/guards/owner-only.guard';
import { AllowWhenSuspended } from './access/allow-when-suspended.decorator';
import { BillingWebhooksService } from './billing-webhooks.service';
import { BillingService } from './billing.service';
import { renderInvoicePdf } from './invoice-pdf';

export class SubscribeDto {
  @IsString()
  @Length(1, 64)
  planId!: string;

  @IsEnum(BillingInterval)
  interval!: BillingInterval;

  @IsString()
  @Matches(/^[A-Za-z0-9_-]{8,100}$/, {
    message: 'idempotencyKey must be 8-100 letters, digits, - or _',
  })
  idempotencyKey!: string;
}

export class ConfirmSubscriptionDto {
  @IsString()
  @Length(1, 100)
  subscriptionId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  paymentId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  signature?: string;
}

export class ChangePlanDto {
  @IsString()
  @Length(1, 64)
  planId!: string;

  @IsOptional()
  @IsEnum(BillingInterval)
  interval?: BillingInterval;
}

export class CancelSubscriptionDto {
  @IsOptional()
  @IsBoolean()
  atPeriodEnd?: boolean;
}

export class SimulateDto {
  @IsIn(BILLING_SIMULATIONS)
  event!: BillingSimulation;
}

// The restaurant's own subscription. Everything here stays reachable while
// the account is suspended (that's how the owner gets back in); the owner
// alone manages it — managers get AUTH_OWNER_ONLY.
@ApiTags('billing')
@ApiBearerAuth()
@Controller('billing')
@AllowWhenSuspended()
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  /** Banner / lock screen: any staff member of the restaurant. */
  @Get('status')
  @Roles(
    UserRole.RESTAURANT_ADMIN,
    UserRole.WAITER,
    UserRole.KITCHEN,
    UserRole.CASHIER,
  )
  status(@CurrentTenant() restaurantId: string) {
    return this.billing.status(restaurantId);
  }

  @Get()
  @Roles(UserRole.RESTAURANT_ADMIN)
  @UseGuards(OwnerOnlyGuard)
  overview(@CurrentTenant() restaurantId: string) {
    return this.billing.overview(restaurantId);
  }

  @Post('subscribe')
  @Roles(UserRole.RESTAURANT_ADMIN)
  @UseGuards(OwnerOnlyGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  subscribe(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Body() dto: SubscribeDto,
  ) {
    return this.billing.subscribe(user, restaurantId, dto);
  }

  @Post('subscribe/confirm')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.RESTAURANT_ADMIN)
  @UseGuards(OwnerOnlyGuard)
  confirm(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Body() dto: ConfirmSubscriptionDto,
  ) {
    return this.billing.confirm(user, restaurantId, dto);
  }

  @Post('change-plan')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.RESTAURANT_ADMIN)
  @UseGuards(OwnerOnlyGuard)
  changePlan(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Body() dto: ChangePlanDto,
  ) {
    return this.billing.changePlan(user, restaurantId, dto);
  }

  @Post('cancel')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.RESTAURANT_ADMIN)
  @UseGuards(OwnerOnlyGuard)
  cancel(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Body() dto: CancelSubscriptionDto,
  ) {
    return this.billing.cancel(user, restaurantId, dto.atPeriodEnd ?? true);
  }

  @Get('manage-url')
  @Roles(UserRole.RESTAURANT_ADMIN)
  @UseGuards(OwnerOnlyGuard)
  manageUrl(@CurrentTenant() restaurantId: string) {
    return this.billing.manageUrl(restaurantId);
  }

  @Get('invoices/:id/pdf')
  @Roles(UserRole.RESTAURANT_ADMIN)
  @UseGuards(OwnerOnlyGuard)
  async invoicePdf(
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
  ) {
    const invoice = await this.billing.invoice(restaurantId, id);
    const plan = await this.billing.status(restaurantId);
    const pdf = await renderInvoicePdf({
      ...invoice,
      amount: invoice.amount.toFixed(2),
      planName: plan.planName,
    });
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: `attachment; filename="snapdine-invoice-${invoice.number ?? invoice.id}.pdf"`,
    });
  }

  /** Dev/test only (404 unless BILLING_PROVIDER=test outside production). */
  @Post('dev/simulate')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.RESTAURANT_ADMIN)
  @UseGuards(OwnerOnlyGuard)
  simulate(@CurrentTenant() restaurantId: string, @Body() dto: SimulateDto) {
    return this.billing.simulate(restaurantId, dto.event);
  }
}

// Subscription webhooks, verified against the exact raw body. Separate URL
// (and secret) from Module 8's diner-payment webhooks.
@ApiTags('billing')
@Controller('billing/webhooks')
@Public()
@NoAudit() // raw gateway payloads never enter the trail
@SkipThrottle()
export class BillingWebhooksController {
  constructor(private readonly webhooks: BillingWebhooksService) {}

  @Post(':provider')
  @HttpCode(HttpStatus.OK)
  receive(
    @Param('provider') provider: string,
    @Req() req: RawBodyRequest<Request>,
    @Headers() headers: Record<string, string>,
  ) {
    return this.webhooks.receive(provider, req.rawBody, headers);
  }
}
