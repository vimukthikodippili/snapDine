import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { OrderStatus as DbOrderStatus, Prisma } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import {
  AdminOrderSummary,
  OrderStatus,
  Paginated,
  UserRole,
} from '@snapdine/types';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { Roles } from '../auth/decorators/roles.decorator';
import { NOT_PRE_SALE } from './order-scopes';

class OrdersQuery {
  /** Comma-separated statuses, e.g. PLACED,PREPARING. */
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.split(',').filter(Boolean) : value,
  )
  @IsArray()
  @ArrayMaxSize(10)
  @IsEnum(OrderStatus, { each: true })
  status?: OrderStatus[];

  /** Opaque cursor from the previous page's `nextCursor`. */
  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 25;
}

// Newest-first order feed for the admin dashboard and Orders page. Cursor
// pagination (by id, ordered by createdAt+id) stays correct while new orders
// keep arriving at the top — offset pagination would skip or repeat rows.
@ApiTags('orders (admin)')
@ApiBearerAuth()
@Controller('admin/orders')
@Roles(UserRole.RESTAURANT_ADMIN)
export class AdminOrdersController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(
    @CurrentTenant() restaurantId: string,
    @Query() query: OrdersQuery,
  ): Promise<Paginated<AdminOrderSummary>> {
    const where: Prisma.OrderWhereInput = {
      restaurantId,
      // Open register sales (DRAFT/HELD…) aren't orders until they're paid.
      ...(query.status?.length
        ? { status: { in: query.status as DbOrderStatus[] } }
        : { status: NOT_PRE_SALE }),
    };
    // A cursor from another restaurant simply finds nothing to anchor on.
    const anchor = query.cursor
      ? await this.prisma.order.findFirst({
          where: { id: query.cursor, restaurantId },
          select: { id: true },
        })
      : null;

    const rows = await this.prisma.order.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      ...(anchor ? { cursor: { id: anchor.id }, skip: 1 } : {}),
      select: {
        id: true,
        status: true,
        totalAmount: true,
        createdAt: true,
        table: { select: { id: true, label: true } },
        items: { select: { quantity: true } },
      },
    });

    const page = rows.slice(0, query.limit);
    return {
      items: page.map((o) => ({
        id: o.id,
        status: o.status as OrderStatus,
        table: o.table,
        itemCount: o.items.reduce((sum, i) => sum + i.quantity, 0),
        totalAmount: o.totalAmount.toFixed(2),
        createdAt: o.createdAt.toISOString(),
      })),
      nextCursor: rows.length > query.limit ? page[page.length - 1].id : null,
    };
  }
}
