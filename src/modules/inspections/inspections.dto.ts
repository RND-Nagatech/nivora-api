import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class InspectionListDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(50) limit = 20;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsString() @Matches(/^TOK-WS\d{6,}-\d{6,}$/) storeId?: string;
  @IsOptional() @IsIn(['all', 'tomorrow', 'today', 'overdue']) expiry:
    'all' | 'tomorrow' | 'today' | 'overdue' = 'all';
}
export class InspectionBatchDto {
  @IsString() @Matches(/^IPT-WS\d{6,}-\d{6,}$/) batchId!: string;
  @IsInt() @Min(1) @Max(2147483647) version!: number;
  @IsInt() @Min(0) @Max(100000000) sold!: number;
  @IsInt() @Min(0) @Max(100000000) remaining!: number;
  @IsInt() @Min(0) @Max(100000000) returned!: number;
  @IsInt() @Min(0) @Max(100000000) destroyed!: number;
  @IsInt() @Min(0) @Max(100000000) variance!: number;
  @IsOptional() @IsString() @MaxLength(200) destructionReason?: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}
export class CreateInspectionDto {
  @IsString() @Matches(/^TOK-WS\d{6,}-\d{6,}$/) storeId!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => InspectionBatchDto)
  items!: InspectionBatchDto[];
}
export class InspectionBatchParam {
  @Matches(/^IPT-WS\d{6,}-\d{6,}$/) id!: string;
}
export class InspectionReturnParam {
  @Matches(/^ICK-WS\d{6,}-\d{6,}$/) id!: string;
}
export class ReceiveInspectionReturnDto {
  @IsIn(['restock', 'discard']) disposition!: 'restock' | 'discard';
  @IsOptional() @IsString() @MinLength(3) @MaxLength(200) reason?: string;
}
