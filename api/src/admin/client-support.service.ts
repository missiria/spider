import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuthService } from '../auth/auth.service';
import { SignupService } from '../auth/signup.service';
import { User } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';
import { WorkspacesService } from '../workspaces/workspaces.service';
import { AdminAction, AdminActionKind } from './entities/admin-action.entity';

/** What a super admin can do on a client account to help them. Callers sit behind SuperAdminGuard. */
@Injectable()
export class ClientSupportService {
  private readonly logger = new Logger('ClientSupport');

  constructor(
    @InjectRepository(AdminAction)
    private readonly actions: Repository<AdminAction>,
    private readonly users: UsersService,
    private readonly workspaces: WorkspacesService,
    private readonly auth: AuthService,
    private readonly signup: SignupService,
  ) {}

  /** MITP-1070: a one-hour read-only session on the client's account. */
  async startPreview(
    targetId: number,
    actorId: number,
    ip: string,
    userAgent?: string,
  ) {
    const target = await this.clientAccount(targetId, actorId);
    if (!target.is_active) {
      throw new BadRequestException(
        'This account is deactivated. Reactivate it to preview it.',
      );
    }
    const actor = await this.users.findById(actorId);
    if (!actor) throw new ForbiddenException('Super admin only');
    // logged first: no preview without a trace
    await this.record('preview', actorId, targetId, ip);
    return this.auth.issuePreview(target, actor, userAgent);
  }

  /** MITP-1071: replaces the password; the account's active state does not change. */
  async setPassword(
    targetId: number,
    password: string,
    actorId: number,
    ip: string,
  ): Promise<void> {
    const target = await this.clientAccount(targetId, actorId);
    await this.record('set_password', actorId, targetId, ip);
    await this.signup.changePassword(target, password);
    this.auth.clearFailures(target.email);
  }

  /** An approved account that is neither the caller nor another super admin. */
  private async clientAccount(id: number, actorId: number): Promise<User> {
    if (id === actorId) {
      throw new BadRequestException('This is your own account');
    }
    const user = await this.users.findById(id);
    if (!user || user.approval_status !== 'approved') {
      throw new NotFoundException('Account not found');
    }
    if (await this.workspaces.isSuperAdmin(user)) {
      throw new ForbiddenException('Not available on a super admin account');
    }
    return user;
  }

  private async record(
    action: AdminActionKind,
    actorId: number,
    targetId: number,
    ip: string,
  ) {
    await this.actions.insert({
      action,
      actor_id: actorId,
      target_id: targetId,
      ip: ip.slice(0, 64),
    });
    this.logger.log(`${action} actor=${actorId} target=${targetId} ip=${ip}`);
  }
}
