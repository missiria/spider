import { Module } from '@nestjs/common';
import { GoogleAuthModule } from '../google/google-auth.module';
import { GscService } from './gsc.service';

@Module({
  imports: [GoogleAuthModule],
  providers: [GscService],
  exports: [GscService],
})
export class GscModule {}
