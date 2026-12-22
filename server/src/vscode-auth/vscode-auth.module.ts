import { Module } from '@nestjs/common';
import { ApiKeysModule } from '../api-keys/api-keys.module';
import { UsersModule } from '../users/users.module';
import { VscodeAuthController } from './vscode-auth.controller';
import { VscodeBearerMiddleware } from './vscode-bearer.middleware';

/** VS Code remote sign-in: the PKCE code / token routes and the Bearer middleware (FR-12). */
@Module({
  imports: [ApiKeysModule, UsersModule],
  controllers: [VscodeAuthController],
  providers: [VscodeBearerMiddleware],
  exports: [VscodeBearerMiddleware, ApiKeysModule, UsersModule],
})
export class VscodeAuthModule {}
