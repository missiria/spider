import { Module } from '@nestjs/common';
import { GscModule } from '../gsc/gsc.module';
import { PropertiesModule } from '../properties/properties.module';
import { SyncModule } from '../sync/sync.module';
import { GoogleAuthModule } from './google-auth.module';
import { GoogleController } from './google.controller';

@Module({
  imports: [GoogleAuthModule, GscModule, PropertiesModule, SyncModule],
  controllers: [GoogleController],
})
export class GoogleModule {}
