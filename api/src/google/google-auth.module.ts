import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GoogleConnectionEvent } from './entities/google-connection-event.entity';
import { GoogleConnection } from './entities/google-connection.entity';
import { GoogleOAuthState } from './entities/google-oauth-state.entity';
import { GoogleConnectionsService } from './google-connections.service';
import { GoogleOAuthClient } from './google-oauth.client';

/** Grants and tokens only; the HTTP endpoints are in GoogleModule. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      GoogleConnection,
      GoogleOAuthState,
      GoogleConnectionEvent,
    ]),
  ],
  providers: [GoogleOAuthClient, GoogleConnectionsService],
  exports: [GoogleConnectionsService],
})
export class GoogleAuthModule {}
