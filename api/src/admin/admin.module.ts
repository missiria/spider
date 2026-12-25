import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';
import { ClientSupportService } from './client-support.service';
import { AdminAction } from './entities/admin-action.entity';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IntegrationsModule } from '../integrations/integrations.module';
import { Property } from '../properties/entities/property.entity';
import { User } from '../users/entities/user.entity';
import { WorkspaceMember } from '../workspaces/entities/workspace-member.entity';
import { Workspace } from '../workspaces/entities/workspace.entity';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { SuperAdminGuard } from './super-admin.guard';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      User,
      Workspace,
      WorkspaceMember,
      Property,
      AdminAction,
    ]),
    WorkspacesModule,
    IntegrationsModule,
    AuthModule,
    UsersModule,
  ],
  controllers: [AdminController],
  providers: [AdminService, ClientSupportService, SuperAdminGuard],
})
export class AdminModule {}
