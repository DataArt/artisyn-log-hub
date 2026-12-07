import { Global, Module } from '@nestjs/common';
import { RepoVisibilityService } from './repo-visibility.service';
import { SecretScanService } from './secret-scan.service';

/**
 * Global module of the background secret scan (KB `secret-audit.md`): one `SecretScanService`
 * per worker, injectable by ingest (the post-commit nudge) and by the team / repo-settings code
 * that invalidates scans, without importing this module. Depends only on the global DB,
 * scheduler and rebuild-governor providers, so it never forms an import cycle.
 */
@Global()
@Module({
  providers: [SecretScanService, RepoVisibilityService],
  exports: [SecretScanService],
})
export class SecretScanModule {}
