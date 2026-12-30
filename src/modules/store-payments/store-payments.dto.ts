import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsISO8601,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class StorePaymentListDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(50) limit = 20;
  @IsOptional() @Matches(/^(20\d\d|21\d\d)-(0[1-9]|1[0-2])$/) month?: string;
  @IsOptional() @IsIn(['all', 'unpaid', 'partial', 'paid']) status:
    'all' | 'unpaid' | 'partial' | 'paid' = 'all';
}
export class SettlementParam {
  @Matches(/^TGH-WS\d{6,}-\d{6,}$/) id!: string;
}
export class RecordStorePaymentDto {
  @IsString() @Matches(/^TGH-WS\d{6,}-\d{6,}$/) settlementId!: string;
  @IsInt() @Min(1) @Max(1000000000000) amount!: number;
  @IsIn(['cash', 'transfer', 'qris', 'other']) method!:
    'cash' | 'transfer' | 'qris' | 'other';
  @IsOptional() @IsString() @MaxLength(120) reference?: string;
  @IsOptional() @IsISO8601() paidAt?: string;
}
