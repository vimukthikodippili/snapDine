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
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Transform, Type } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { Request } from 'express';
import {
  GuestJwtPayload,
  JwtPayload,
  PaymentShareKind,
  SPLIT_PARTS_MAX,
  SPLIT_PARTS_MIN,
  UserRole,
} from '@snapdine/types';
import {
  CurrentTenant,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { IsMoney } from '../../common/validation/is-money';
import { GuestRoute, Public } from '../auth/decorators/public.decorator';
import { NoAudit } from '../audit/audit.decorators';
import { Roles } from '../auth/decorators/roles.decorator';
import { GuestPaymentsService } from './guest-payments.service';
import { renderReceiptPdf } from './receipts/receipt-pdf';
import { ReceiptService } from './receipts/receipt.service';
import { PaymentWebhooksService } from './webhooks/payment-webhooks.service';

const trimLower = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() || undefined : value;

export class GuestPaymentDto {
  @IsEnum(PaymentShareKind)
  mode!: PaymentShareKind;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(SPLIT_PARTS_MIN)
  @Max(SPLIT_PARTS_MAX)
  parts?: number;

  @IsOptional()
  @IsMoney({ max: 1_000_000 })
  tipAmount?: string;

  /** Optional: email the receipt here once paid. */
  @IsOptional()
  @Transform(trimLower)
  @IsEmail({}, { message: 'Enter a valid email address' })
  @MaxLength(254)
  receiptEmail?: string;

  @IsString()
  @Length(8, 100)
  idempotencyKey!: string;
}

export class ConfirmTestPaymentDto {
  @IsString()
  @MaxLength(30)
  cardNumber!: string;
}

export class RazorpayVerifyDto {
  @IsString()
  @Matches(/^order_[A-Za-z0-9]+$/, { message: 'Invalid Razorpay order id' })
  razorpayOrderId!: string;

  @IsString()
  @Matches(/^pay_[A-Za-z0-9]+$/, { message: 'Invalid Razorpay payment id' })
  razorpayPaymentId!: string;

  @IsString()
  @Matches(/^[a-f0-9]{64}$/, { message: 'Invalid signature' })
  razorpaySignature!: string;
}

export class EmailReceiptDto {
  @Transform(trimLower)
  @IsEmail({}, { message: 'Enter a valid email address' })
  @MaxLength(254)
  email!: string;
}

const pdf = (buffer: Buffer, receiptNumber: string) =>
  new StreamableFile(buffer, {
    type: 'application/pdf',
    disposition: `inline; filename="receipt-${receiptNumber}.pdf"`,
  });

// Guest checkout (Modules 6 & 8). Amounts are computed server-side from the
// bill; the client only says *how* it wants to pay.
@ApiTags('customer')
@ApiBearerAuth()
@Controller('customer')
@GuestRoute()
export class CustomerPaymentsController {
  constructor(
    private readonly payments: GuestPaymentsService,
    private readonly receipts: ReceiptService,
  ) {}

  @Get('bill')
  bill(@CurrentUser() guest: GuestJwtPayload) {
    return this.payments.bill(guest);
  }

  @Post('payments')
  createIntent(
    @CurrentUser() guest: GuestJwtPayload,
    @Body() dto: GuestPaymentDto,
  ) {
    return this.payments.createIntent(guest, dto);
  }

  /** TEST provider: the card simulator. */
  @Post('payments/:id/confirm')
  @HttpCode(HttpStatus.OK)
  confirm(
    @CurrentUser() guest: GuestJwtPayload,
    @Param('id') id: string,
    @Body() dto: ConfirmTestPaymentDto,
  ) {
    return this.payments.confirmTest(guest, id, dto.cardNumber);
  }

  /** Razorpay Checkout's success handler → signature check → settle. */
  @Post('payments/:id/verify')
  @HttpCode(HttpStatus.OK)
  verify(
    @CurrentUser() guest: GuestJwtPayload,
    @Param('id') id: string,
    @Body() dto: RazorpayVerifyDto,
  ) {
    return this.payments.verifyFromClient(guest, id, dto);
  }

  // A guest's receipts stay theirs even after the table is cleared.
  private scope(guest: GuestJwtPayload) {
    return {
      restaurantId: guest.restaurantId,
      guestSessionId: guest.sessionId,
    };
  }

  @Get('payments/:id/receipt')
  receipt(@CurrentUser() guest: GuestJwtPayload, @Param('id') id: string) {
    return this.receipts.build(id, this.scope(guest));
  }

  @Get('payments/:id/receipt/pdf')
  async receiptPdf(
    @CurrentUser() guest: GuestJwtPayload,
    @Param('id') id: string,
  ) {
    const receipt = await this.receipts.build(id, this.scope(guest));
    return pdf(await renderReceiptPdf(receipt), receipt.receiptNumber);
  }

  @Post('payments/:id/receipt/email')
  @HttpCode(HttpStatus.ACCEPTED)
  async emailReceipt(
    @CurrentUser() guest: GuestJwtPayload,
    @Param('id') id: string,
    @Body() dto: EmailReceiptDto,
  ) {
    await this.receipts.build(id, this.scope(guest)); // 404 unless it's theirs
    void this.receipts.email(id, dto.email);
    return { queued: true };
  }

  /** Spec route: the receipt(s) covering one order of this guest's table. */
  @Get('orders/:id/receipt')
  orderReceipts(
    @CurrentUser() guest: GuestJwtPayload,
    @Param('id') id: string,
  ) {
    return this.receipts.forOrder(id, {
      restaurantId: guest.restaurantId,
      tableId: guest.tableId,
    });
  }
}

// The link in receipt emails: signed, expires after 90 days, no login.
@ApiTags('public')
@Controller('public/receipts')
@Public()
export class PublicReceiptsController {
  constructor(private readonly receipts: ReceiptService) {}

  @Get(':token')
  view(@Param('token') token: string) {
    return this.receipts.build(this.receipts.paymentIdFromToken(token));
  }

  @Get(':token/pdf')
  async pdf(@Param('token') token: string) {
    const receipt = await this.receipts.build(
      this.receipts.paymentIdFromToken(token),
    );
    return pdf(await renderReceiptPdf(receipt), receipt.receiptNumber);
  }
}

// Staff: print or email any receipt of their restaurant (waiter app, admin).
@ApiTags('waiter')
@ApiBearerAuth()
@Controller('waiter/payments')
@Roles(UserRole.WAITER, UserRole.RESTAURANT_ADMIN)
export class StaffReceiptsController {
  constructor(private readonly receipts: ReceiptService) {}

  @Get(':id/receipt')
  receipt(@CurrentTenant() restaurantId: string, @Param('id') id: string) {
    return this.receipts.build(id, { restaurantId });
  }

  @Get(':id/receipt/pdf')
  async receiptPdf(
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
  ) {
    const receipt = await this.receipts.build(id, { restaurantId });
    return pdf(await renderReceiptPdf(receipt), receipt.receiptNumber);
  }

  @Post(':id/receipt/email')
  @HttpCode(HttpStatus.ACCEPTED)
  async email(
    @CurrentUser() _user: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
    @Body() dto: EmailReceiptDto,
  ) {
    await this.receipts.build(id, { restaurantId });
    void this.receipts.email(id, dto.email);
    return { queued: true };
  }
}

// Gateways call back here, verified against the exact raw body. Exempt from
// rate limiting (gateways burst and retry); idempotent per event id.
@ApiTags('payments')
@Controller('payments/webhooks')
@Public()
// The raw gateway payload never goes into the trail; the service records
// the outcome (paid / failed / refunded) instead.
@NoAudit()
@SkipThrottle()
export class PaymentWebhooksController {
  constructor(private readonly webhooks: PaymentWebhooksService) {}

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
