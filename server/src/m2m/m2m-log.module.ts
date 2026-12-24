import { Module } from '@nestjs/common';
import { M2mLogService } from './m2m-log.service';

/** Apart from `M2mModule`, because the retention job of `SessionsModule` needs only the log. */
@Module({
  providers: [M2mLogService],
  exports: [M2mLogService],
})
export class M2mLogModule {}
