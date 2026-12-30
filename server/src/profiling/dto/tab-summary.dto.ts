import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsObject,
  IsString,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';
import type { TabRecord } from '../profiling-bridge';

const MAX_RECORDS = 50;
const MAX_REQUESTS = 100;

class TabRequestDto {
  /** `<METHOD> <route template>`. */
  @IsString()
  route: string;

  /** All requests of the route. */
  @IsInt()
  @Min(0)
  count: number;

  /** The most identical ones. */
  @IsInt()
  @Min(0)
  repeats: number;
}

class TabRecordDto implements TabRecord {
  @Matches(/^[a-z0-9-]{1,40}$/)
  tab: string;

  // `ValidateNested` alone lets `null` elements through.
  @IsArray()
  @ArrayMaxSize(MAX_REQUESTS)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => TabRequestDto)
  requests: TabRequestDto[];

  @IsInt()
  @Min(0)
  walks: number;
}

export class TabSummaryDto {
  @IsArray()
  @ArrayMaxSize(MAX_RECORDS)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => TabRecordDto)
  records: TabRecordDto[];
}
