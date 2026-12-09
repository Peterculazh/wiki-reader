import {
  IsISO8601,
  IsInt,
  Min,
  Max,
  IsArray,
  ArrayNotEmpty,
  IsString,
  IsOptional,
  IsNumber,
  IsUUID,
} from 'class-validator';
import type { DigestItem } from '@app/contracts';
import { IsDigestItems } from './digestItemDTO.js';

export class CreateDigestDTO {
  /** One per digest run: a repeat of the same run is saved once */
  @IsUUID('4')
  runId: string;

  @IsISO8601()
  generatedAt: string;

  @IsInt()
  @Min(1)
  @Max(24)
  hours: number;

  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  wikis: string[];

  @IsOptional()
  @IsISO8601()
  dataUntil: string | null;

  @IsInt()
  @Min(0)
  skippedPages: number;

  @IsNumber()
  @Min(0)
  costUsd: number;

  @IsArray()
  @IsDigestItems()
  items: DigestItem[];
}
