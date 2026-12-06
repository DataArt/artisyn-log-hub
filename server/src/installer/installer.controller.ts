import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { join } from 'path';
import { resolveStaticDir } from '../common/static-dir';

// dev: server/src/installer -> server/src/public/static.
// ncc bundle: dist/ -> dist/public/static (a fixed '..' overshoots — see resolveStaticDir).
const STATIC_DIR = resolveStaticDir(__dirname);
const TGZ_PATH = join(STATIC_DIR, 'artisyn-hooks-installer.tgz');

/**
 * Public, unauthenticated download endpoint for the hooks installer tarball.
 *
 * Old clients and installers append `?v=<version>` to the download URL. Until FR-28 that
 * value was recorded into `latest-hook-version.json` in the served static dir and moved the
 * "latest hook version" baseline, so any anonymous caller could change it. The parameter is
 * now ignored: the tarball is served for any (or no) `?v=`, nothing is written to disk, and
 * the baseline comes only from the bundled `installer-version.json` (see HookStateService).
 */
@Controller('static')
export class InstallerController {
  @Get('artisyn-hooks-installer.tgz')
  downloadInstaller(@Res() res: Response) {
    res.sendFile(TGZ_PATH);
  }
}
