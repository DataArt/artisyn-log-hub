import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { PatModule } from '../pat/pat.module';
import { HealthController } from './health.controller';

@Module({
  imports: [TerminusModule, PatModule],
  controllers: [HealthController],
})
export class HealthModule {}
