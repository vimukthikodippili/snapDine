import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import type { Response } from 'express';
import { AuditCategory, UserRole } from '@snapdine/types';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditRead } from '../audit/audit.decorators';
import { AuditService } from '../audit/audit.service';
import { Roles } from '../auth/decorators/roles.decorator';
import { CreateTableDto } from './dto/create-table.dto';
import { UpdateTableDto } from './dto/update-table.dto';
import { QrPrintService } from './qr-print.service';
import { TablesService } from './tables.service';

class QrImageQuery {
  @IsOptional()
  @IsIn(['png', 'svg'])
  format: 'png' | 'svg' = 'png';

  @IsOptional()
  @IsIn(['1', 'true'])
  download?: string;
}

class QrPdfQuery {
  // Comma-separated table ids; omitted = every table.
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.split(',').filter(Boolean) : value,
  )
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  ids?: string[];
}

const nullable = (_: unknown, v: unknown) => v !== null && v !== undefined;

class AssignSectionDto {
  /** Section name; null = tables without a section. */
  @ValidateIf(nullable)
  @IsString()
  @MaxLength(40)
  section!: string | null;

  /** Waiter to assign; null unassigns the section. */
  @ValidateIf(nullable)
  @IsString()
  waiterId!: string | null;
}

const safeFilename = (value: string) =>
  value.replace(/[^a-zA-Z0-9-_]+/g, '-').replace(/^-+|-+$/g, '') || 'table';

// Table setup (admin only). Day-to-day status changes live on
// StaffTablesController.
@ApiTags('tables')
@ApiBearerAuth()
@Controller('admin/tables')
@Roles(UserRole.RESTAURANT_ADMIN)
export class TablesController {
  constructor(
    private readonly tablesService: TablesService,
    private readonly qrPrint: QrPrintService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  findAll(@CurrentTenant() restaurantId: string) {
    return this.tablesService.getFloor(restaurantId);
  }

  @Post()
  create(@CurrentTenant() restaurantId: string, @Body() dto: CreateTableDto) {
    return this.tablesService.create(restaurantId, dto);
  }

  // Print-ready table tents for some (?ids=) or all tables.
  @Get('qr.pdf')
  @AuditRead({ category: AuditCategory.TABLES, action: 'tables.qr_printed' })
  async qrPdf(
    @CurrentTenant() restaurantId: string,
    @Query() query: QrPdfQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const restaurant = await this.prisma.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      select: { name: true, slug: true },
    });
    const tables = await this.tablesService.tablesForPrinting(
      restaurantId,
      query.ids,
    );
    const stream = this.qrPrint.render(restaurant.name, tables);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${safeFilename(restaurant.slug)}-table-qr-codes.pdf"`,
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(stream);
  }

  @Put('assignments')
  assignSection(
    @CurrentTenant() restaurantId: string,
    @Body() dto: AssignSectionDto,
  ) {
    return this.tablesService.assignSection(
      restaurantId,
      dto.section,
      dto.waiterId,
    );
  }

  @Patch(':id')
  update(
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
    @Body() dto: UpdateTableDto,
  ) {
    return this.tablesService.update(restaurantId, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@CurrentTenant() restaurantId: string, @Param('id') id: string) {
    return this.tablesService.remove(restaurantId, id);
  }

  // The table's *current* code as PNG/SVG. Never rotates it — safe to
  // download and print as often as needed.
  @Get(':id/qr')
  async qrImage(
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
    @Query() query: QrImageQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { table, image } = await this.tablesService.qrImage(
      restaurantId,
      id,
      query.format,
    );
    // Inline previews in the admin screen aren't downloads; files are.
    if (query.download) {
      await this.audit.record({
        category: AuditCategory.TABLES,
        action: 'tables.qr_downloaded',
        restaurantId,
        entity: {
          type: 'RestaurantTable',
          id: table.id,
          label: `Table ${table.label}`,
        },
        metadata: { format: query.format },
      });
    }
    const filename = `table-${safeFilename(table.label)}-qr.${query.format}`;
    res.set({
      'Content-Type': query.format === 'png' ? 'image/png' : 'image/svg+xml',
      'Content-Disposition': `${query.download ? 'attachment' : 'inline'}; filename="${filename}"`,
      'Cache-Control': 'private, no-cache',
    });
    return new StreamableFile(
      typeof image === 'string' ? Buffer.from(image, 'utf8') : image,
    );
  }

  // POST, not GET: issuing a QR rotates the table's token and revokes every
  // previously printed code — a state change, never safe to prefetch/cache.
  @Post(':id/qr')
  generateQr(@CurrentTenant() restaurantId: string, @Param('id') id: string) {
    return this.tablesService.generateQr(restaurantId, id);
  }
}
