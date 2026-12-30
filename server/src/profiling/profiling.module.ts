import { Module } from '@nestjs/common';
import {
  ProfilingAdminController,
  TabSummaryController,
} from './profiling.controller';

@Module({ controllers: [TabSummaryController, ProfilingAdminController] })
export class ProfilingModule {}
