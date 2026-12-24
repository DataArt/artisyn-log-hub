import { Global, Module } from '@nestjs/common';
import { ServerSettingsModule } from '../../server-settings/server-settings.module';
import { IngestTempFiles } from './ingest-temp-files.service';
import { LogBlocksMigrationStatus } from './log-blocks-migration-status';
import { LogBodyReader } from './log-body-reader';
import { LogBodyText } from './log-body-text';
import { LogBodyWriter } from './log-body-writer';

/**
 * Global module of the stored log bodies: the only code that reads or writes `log_blocks`, apart
 * from SQL over the view `log_body_blocks`.
 */
@Global()
@Module({
  imports: [ServerSettingsModule],
  providers: [
    IngestTempFiles,
    LogBlocksMigrationStatus,
    LogBodyReader,
    LogBodyText,
    LogBodyWriter,
  ],
  exports: [
    IngestTempFiles,
    LogBlocksMigrationStatus,
    LogBodyReader,
    LogBodyText,
    LogBodyWriter,
  ],
})
export class BodyBlocksModule {}
