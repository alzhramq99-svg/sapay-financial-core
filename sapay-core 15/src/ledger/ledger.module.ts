import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { LedgerController } from './ledger.controller';
import { DemoController } from './demo.controller';

@Module({
  imports: [AuthModule],
  controllers: [LedgerController, DemoController],
})
export class LedgerModule {}
