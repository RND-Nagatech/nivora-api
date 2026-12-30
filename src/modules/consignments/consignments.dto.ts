import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class ConsignmentItemDto {
  @IsString()
  productId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000000000)
  qty!: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000000000000)
  unitPrice?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  batchCode?: string;

  @IsOptional()
  @IsISO8601()
  productionDate?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  shelfLifeDays?: number;

  @IsOptional()
  @IsISO8601()
  expiryDate?: string;
}

export class CreateConsignmentDto {
  @IsString()
  storeId!: string;

  @IsISO8601()
  consignmentDate!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ConsignmentItemDto)
  items!: ConsignmentItemDto[];

  @IsOptional()
  @IsIn(['draft', 'confirmed'])
  mode?: 'draft' | 'confirmed';
}

export class UpdateConsignmentDraftDto {
  @IsString()
  storeId!: string;

  @IsISO8601()
  consignmentDate!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ConsignmentItemDto)
  items!: ConsignmentItemDto[];
}

export class ListConsignmentsDto {
  @IsOptional()
  @IsIn(['all', 'draft', 'confirmed', 'voided'])
  status?: 'all' | 'draft' | 'confirmed' | 'voided';

  @IsOptional()
  @IsString()
  @MaxLength(64)
  storeId?: string;

  @IsOptional()
  @Transform(({ value }) => toIdList(value))
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  storeIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(64)
  productId?: string;

  @IsOptional()
  @Transform(({ value }) => toIdList(value))
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  productIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsISO8601()
  fromDate?: string;

  @IsOptional()
  @IsISO8601()
  toDate?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

function toIdList(value: unknown): unknown {
  const values = Array.isArray(value) ? value : [value];
  if (!values.every((item) => typeof item === 'string')) return value;
  return values.flatMap((item) => (item as string).split(',')).filter(Boolean);
}

export class ConsignmentOptionsDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  storeId?: string;

  @IsOptional()
  @IsISO8601()
  asOf?: string;
}

export class VoidConsignmentDto {
  @IsString()
  @MaxLength(120)
  reason!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
