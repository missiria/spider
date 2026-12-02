import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IntegrationsModule } from '../integrations/integrations.module';
import { Property } from '../properties/entities/property.entity';
import { PropertiesModule } from '../properties/properties.module';
import { User } from '../users/entities/user.entity';
import { Workspace } from '../workspaces/entities/workspace.entity';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { PropertyTransferEvent } from './entities/property-transfer-event.entity';
import { PropertyTransfer } from './entities/property-transfer.entity';
import {
  PropertyTransferController,
  TransfersController,
} from './transfers.controller';
import { TransfersService } from './transfers.service';

/** MISS-0204 — property ownership transfer (ADR-0010). */
@Module({
  imports: [
    ConfigModule,
    TypeOrmModule.forFeature([
      PropertyTransfer,
      PropertyTransferEvent,
      Property,
      User,
      Workspace,
    ]),
    PropertiesModule,
    WorkspacesModule,
    IntegrationsModule,
  ],
  providers: [TransfersService],
  controllers: [PropertyTransferController, TransfersController],
  exports: [TransfersService],
})
export class TransfersModule {}
