import {
  IsIn,
  IsInt,
  Matches,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreateWorkspaceDto {
  @IsString() @MaxLength(120) businessName!: string;
}

export class UpdateWorkspaceDto {
  @IsString() @MaxLength(120) businessName!: string;
  @IsOptional() @IsString() @MaxLength(80) businessType?: string;
  @IsOptional() @IsString() @MaxLength(500) address?: string;
}

export class UpdateReceiptProfileDto {
  @IsString() @MaxLength(120) displayName!: string;
  @IsOptional() @IsString() @MaxLength(32) phone?: string;
  @IsOptional() @IsString() @MaxLength(500) address?: string;
  @IsOptional() @IsString() @MaxLength(200) footerText?: string;
}

export class CreateProductDto {
  @IsString() @MaxLength(120) name!: string;
  @IsOptional() @IsString() @MaxLength(64) sku?: string;
  @IsString()
  @IsIn(['pcs', 'box', 'botol', 'pack'])
  unit!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) productionDate!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) expiryDate!: string;
  @Type(() => Number) @IsInt() @Min(0) @Max(1000000000) initialStock!: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000000000000)
  baseReferencePrice?: number;
}

export class UpdateProductDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(64) sku?: string;
  @IsOptional()
  @IsString()
  @IsIn(['pcs', 'box', 'botol', 'pack'])
  unit?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) productionDate?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) expiryDate?: string;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000000000000)
  baseReferencePrice?: number;
}
