import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import { In, IsNull, MoreThan, Repository } from 'typeorm';
import { MailerService } from '../integrations/mailer.service';
import { User } from '../users/entities/user.entity';
import { WorkspaceMember } from '../workspaces/entities/workspace-member.entity';
import { Workspace } from '../workspaces/entities/workspace.entity';
import {
  DEFAULT_WORKSPACE_SLUG,
  WorkspacesService,
} from '../workspaces/workspaces.service';
import { PasswordReset, TokenPurpose } from './entities/password-reset.entity';
import { PropertyTransfer } from '../transfers/entities/property-transfer.entity';
import { isTransferNext } from '../transfers/transfer-rules';
import { avatarHash } from '../users/avatar';

export const RESET_TTL_MS = 30 * 60_000;
export const VERIFY_TTL_MS = 24 * 60 * 60_000;
/** mails of one kind (reset or confirmation) per account per hour; more are silently dropped */
export const MAILS_PER_HOUR = 3;

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

/**
 * Self-service accounts (MISS-0116).
 *
 * Signups land `unverified`: the emailed confirmation link proves the address before an operator
 * ever sees the request (otherwise anyone could pre-claim someone else's email with their own
 * password and have it approved). Re-registering an unverified address replaces that record, so
 * the real owner always wins. Confirmed signups are `pending`: Spider reads Search Console
 * through one shared service account, so an unknown account must never get a workspace (and
 * the ability to add properties) on its own. An operator — an admin of the default workspace —
 * approves, which creates the user's own workspace with them as its admin.
 *
 * Register answers the same way whether or not the email exists, and does the same bcrypt
 * work, so it cannot be used to enumerate accounts. Forgot-password tells the visitor when
 * no active account matches (owner decision, AKHI-0277); its per-IP throttle is what limits probing.
 * Mails are sent in the background so SMTP latency does not show in response times either.
 */
@Injectable()
export class SignupService {
  private readonly logger = new Logger('Signup');
  private readonly publicUrl: string;

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(PasswordReset)
    private readonly resets: Repository<PasswordReset>,
    @InjectRepository(Workspace)
    private readonly workspaceRepo: Repository<Workspace>,
    @InjectRepository(WorkspaceMember)
    private readonly members: Repository<WorkspaceMember>,
    @InjectRepository(PropertyTransfer)
    private readonly transfers: Repository<PropertyTransfer>,
    private readonly workspaces: WorkspacesService,
    private readonly mailer: MailerService,
    config: ConfigService,
  ) {
    this.publicUrl = (config.get<string>('APP_PUBLIC_URL') ?? '').replace(
      /\/+$/,
      '',
    );
  }

  // ---- register --------------------------------------------------------

  async register(input: {
    name: string;
    email: string;
    password: string;
    company?: string;
    /** MISS-0204: only an accept-transfer path is kept (see isTransferNext) */
    next?: string;
  }): Promise<void> {
    const email = input.email.trim().toLowerCase();
    const hash = await bcrypt.hash(input.password, 10);
    const existing = await this.users.findOne({ where: { email } });
    if (existing && existing.approval_status !== 'unverified') {
      // same answer as a fresh signup; the owner of the address can use "forgot password"
      this.logger.log(`register: existing email user=${existing.id}`);
      return;
    }
    // checked before anything changes: a flood of re-registrations cannot keep rewriting the
    // record or retiring links once the hourly mail budget of the address is spent
    if (existing && (await this.capReached(existing.id, 'verify'))) {
      this.logger.warn(`register: hourly cap reached user=${existing.id}`);
      return;
    }
    let user: User;
    if (existing) {
      // nobody proved this address yet: the newest request replaces the old one (so a stranger
      // cannot squat the real owner's email) and older links die (token_version bump). Taking
      // over is still impossible: confirming requires the inbox AND the password of the
      // request being confirmed (verifyEmail).
      existing.name = input.name.trim();
      existing.company = input.company?.trim() || null;
      existing.password_hash = hash;
      existing.token_version += 1;
      user = await this.users.save(existing);
      await this.retireTokens(user.id);
    } else {
      user = await this.users.save(
        this.users.create({
          email,
          name: input.name.trim(),
          company: input.company?.trim() || null,
          password_hash: hash,
          role: 'member',
          is_active: true,
          approval_status: 'unverified',
        }),
      );
    }
    this.logger.log(`register: unverified user=${user.id}`);
    const token = await this.issueToken(user, 'verify', VERIFY_TTL_MS);
    if (!token) return;
    const invited = await this.hasLiveTransferInvite(email);
    const next = invited && isTransferNext(input.next) ? input.next : null;
    this.background(
      this.mailer.send({
        to: [user.email],
        subject: 'Confirm your email for Spider',
        text: [
          `Hi ${user.name},`,
          '',
          'Confirm this address to finish your Spider account request (link valid 24 hours):',
          `${this.publicUrl}/verify-email?token=${token}${next ? `&next=${encodeURIComponent(next)}` : ''}`,
          '',
          invited
            ? 'A property transfer is waiting for this address: once you confirm, your account is ready and you can sign in to accept it.'
            : 'After you confirm, an admin approves your account (usually within one business day); we will email you once you can sign in.',
          'If you did not ask for a Spider account, ignore this email.',
        ].join('\n'),
      }),
    );
  }

  /**
   * Confirms the signup address: the request becomes visible to operators. The password typed
   * at signup is required too, so the inbox owner can only confirm a request they made: if a
   * stranger re-registered the address in between, the owner's password does not match and
   * nothing is confirmed. A wrong password does not consume the link.
   */
  async verifyEmail(
    token: string,
    password: string,
  ): Promise<{ status: 'pending' | 'approved' }> {
    const found = await this.consumable(token, 'verify');
    if (!found || found.user.approval_status !== 'unverified') {
      throw new BadRequestException(
        'This confirmation link is invalid or has expired. Sign up again to get a new one.',
      );
    }
    const { user } = found;
    if (!(await bcrypt.compare(password, user.password_hash))) {
      throw new BadRequestException(
        'That is not the password of this signup. Use the one you chose when you signed up, or sign up again.',
      );
    }
    // MISS-0204: an owner invited this verified address to take over a property, so the
    // account does not wait for an operator: it gets its own workspace like an approval would.
    // Nothing is transferred here; the recipient still signs in and accepts with the code.
    if (await this.hasLiveTransferInvite(user.email)) {
      await this.retireTokens(user.id, 'verify');
      await this.provisionWorkspace(user);
      this.logger.log(
        `verify: auto-approved via transfer invite user=${user.id}`,
      );
      this.background(this.notifyOperators(user, 'transfer'));
      return { status: 'approved' };
    }
    user.approval_status = 'pending';
    await this.users.save(user);
    await this.retireTokens(user.id, 'verify');
    this.logger.log(`verify: pending user=${user.id}`);
    this.background(this.notifyOperators(user));
    return { status: 'pending' };
  }

  // ---- approval (operator only) -----------------------------------------

  async listPending() {
    await this.assertOperator();
    const rows = await this.users.find({
      where: { approval_status: 'pending' },
      order: { created_at: 'ASC' },
    });
    return rows.map((u) => ({
      id: u.id,
      email: u.email,
      avatar_hash: avatarHash(u.email),
      name: u.name,
      company: u.company,
      created_at: u.created_at,
    }));
  }

  /** Creates the user's own workspace (user = its admin) and lets them sign in. */
  async approve(
    id: number,
  ): Promise<{ workspace: { id: number; slug: string } }> {
    await this.assertOperator();
    const user = await this.pendingUser(id);
    const ws = await this.provisionWorkspace(user);
    this.logger.log(`approve: user=${user.id} workspace=${ws.id}`);
    this.background(
      this.mailer.send({
        to: [user.email],
        subject: 'Your Spider account is ready',
        text: [
          `Hi ${user.name},`,
          '',
          'Your Spider account has been approved. Sign in with the email and password you chose:',
          `${this.publicUrl}/login`,
        ].join('\n'),
      }),
    );
    return { workspace: { id: ws.id, slug: ws.slug } };
  }

  async reject(id: number): Promise<void> {
    await this.assertOperator();
    const user = await this.pendingUser(id);
    user.approval_status = 'rejected';
    user.is_active = false;
    await this.users.save(user);
    this.logger.log(`reject: user=${user.id}`);
    this.background(
      this.mailer.send({
        to: [user.email],
        subject: 'Your Spider account request',
        text: `Hi ${user.name},\n\nWe are unable to approve your account request. Contact support if you have questions.`,
      }),
    );
  }

  // ---- password reset ----------------------------------------------------

  async requestPasswordReset(rawEmail: string): Promise<void> {
    const email = rawEmail.trim().toLowerCase();
    const user = await this.users.findOne({ where: { email } });
    // Owner decision (AKHI-0277): say so when no reset mail will be sent, instead of a
    // "check your inbox" that never comes true. One answer for unknown, unverified, pending,
    // rejected and deactivated addresses, so the reply does not reveal which of those it is.
    if (!user || !user.is_active || user.approval_status !== 'approved') {
      throw new NotFoundException(
        'No active account is linked to this email address.',
      );
    }
    const token = await this.issueToken(user, 'reset', RESET_TTL_MS);
    if (!token) return;
    this.background(
      this.mailer.send({
        to: [user.email],
        subject: 'Reset your Spider password',
        text: [
          `Hi ${user.name},`,
          '',
          'Someone asked to reset the password of your Spider account. Open this link to choose a new one (valid 30 minutes, single use):',
          `${this.publicUrl}/reset-password?token=${token}`,
          '',
          'If it was not you, ignore this email: your password stays the same.',
        ].join('\n'),
      }),
    );
  }

  /** Returns the account email so the caller can clear its login lock. */
  async resetPassword(token: string, password: string): Promise<string> {
    const found = await this.consumable(token, 'reset');
    if (!found || found.user.approval_status !== 'approved') {
      throw new BadRequestException(
        'This reset link is invalid or has expired. Ask for a new one.',
      );
    }
    const { user } = found;
    await this.changePassword(user, password);
    this.logger.log(`reset: password changed user=${user.id}`);
    return user.email;
  }

  /** Stores the new password, ends every session and kills every outstanding link. */
  async changePassword(user: User, password: string): Promise<void> {
    user.password_hash = await bcrypt.hash(password, 10);
    // signs the account out everywhere: a reset usually means the old password leaked
    user.token_version += 1;
    await this.users.save(user);
    // every outstanding link of this account dies with the old password
    await this.retireTokens(user.id);
  }

  // ---- tokens ------------------------------------------------------------

  /** New single-use link for `user`, or null past the hourly cap. Returns the raw token. */
  private async issueToken(
    user: User,
    purpose: TokenPurpose,
    ttlMs: number,
  ): Promise<string | null> {
    if (await this.capReached(user.id, purpose)) {
      this.logger.warn(`${purpose}: hourly cap reached user=${user.id}`);
      return null;
    }
    const token = randomBytes(32).toString('base64url');
    await this.resets.save(
      this.resets.create({
        user_id: user.id,
        purpose,
        email: user.email,
        token_version: user.token_version,
        token_hash: sha256(token),
        expires_at: new Date(Date.now() + ttlMs),
        used_at: null,
      }),
    );
    return token;
  }

  private async capReached(
    userId: number,
    purpose: TokenPurpose,
  ): Promise<boolean> {
    const recent = await this.resets.count({
      where: {
        user_id: userId,
        purpose,
        created_at: MoreThan(new Date(Date.now() - 60 * 60_000)),
      },
    });
    return recent >= MAILS_PER_HOUR;
  }

  /**
   * The live row for `token` and its user, or null. A link only works for the address and
   * token_version it was issued for: an email change, a password reset, a session revocation
   * or a deactivation in between kills it.
   */
  private async consumable(
    token: string,
    purpose: TokenPurpose,
  ): Promise<{ row: PasswordReset; user: User } | null> {
    const row = await this.resets.findOne({
      where: {
        token_hash: sha256(token),
        purpose,
        used_at: IsNull(),
        expires_at: MoreThan(new Date()),
      },
    });
    if (!row) return null;
    const user = await this.users.findOne({ where: { id: row.user_id } });
    if (
      !user ||
      !user.is_active ||
      user.email !== row.email ||
      user.token_version !== row.token_version
    ) {
      return null;
    }
    return { row, user };
  }

  private async retireTokens(userId: number, purpose?: TokenPurpose) {
    await this.resets.update(
      { user_id: userId, used_at: IsNull(), ...(purpose ? { purpose } : {}) },
      { used_at: new Date() },
    );
  }

  // ---- helpers -----------------------------------------------------------

  /** Approvals are an operator decision: admins of the default workspace only. */
  private async assertOperator(): Promise<void> {
    const ws = await this.workspaces.current();
    if (ws.slug !== DEFAULT_WORKSPACE_SLUG) {
      throw new ForbiddenException('Only operators can review signups');
    }
  }

  /** The user's own workspace with them as its admin; the account can sign in afterwards. */
  private async provisionWorkspace(user: User): Promise<Workspace> {
    const name = user.company || `${user.name}'s workspace`;
    const ws = await this.workspaceRepo.save(
      this.workspaceRepo.create({ slug: await this.freeSlug(name), name }),
    );
    await this.members.save(
      this.members.create({ workspace_id: ws.id, user_id: user.id }),
    );
    user.approval_status = 'approved';
    user.role = 'admin';
    await this.users.save(user);
    return ws;
  }

  private async hasLiveTransferInvite(email: string): Promise<boolean> {
    return (
      (await this.transfers.count({
        where: {
          recipient_email: email.trim().toLowerCase(),
          status: 'pending',
          expires_at: MoreThan(new Date()),
        },
      })) > 0
    );
  }

  private async pendingUser(id: number): Promise<User> {
    const user = await this.users.findOne({
      where: { id, approval_status: 'pending' },
    });
    if (!user) throw new NotFoundException('Pending signup not found');
    return user;
  }

  private async freeSlug(name: string): Promise<string> {
    const base =
      name
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'workspace';
    for (let i = 0; i < 5; i++) {
      const slug = i === 0 ? base : `${base}-${randomBytes(2).toString('hex')}`;
      if (!(await this.workspaceRepo.count({ where: { slug } }))) return slug;
    }
    return `${base}-${randomBytes(4).toString('hex')}`;
  }

  private async notifyOperators(user: User, via?: 'transfer'): Promise<void> {
    const ws = await this.workspaceRepo.findOne({
      where: { slug: DEFAULT_WORKSPACE_SLUG },
    });
    if (!ws) return;
    const ids = (
      await this.members.find({ where: { workspace_id: ws.id } })
    ).map((m) => m.user_id);
    if (!ids.length) return;
    const admins = await this.users.find({
      where: { id: In(ids), role: 'admin', is_active: true },
    });
    if (!admins.length) return;
    await this.mailer.send({
      to: admins.map((a) => a.email),
      subject: via
        ? `New Spider account (property transfer): ${user.name}`
        : `New Spider signup: ${user.name}`,
      text: via
        ? [
            `${user.name} <${user.email}>${user.company ? ` (${user.company})` : ''} confirmed their email to receive a property transfer, so the account was approved automatically.`,
            '',
            `Members are listed in System: ${this.publicUrl}/system`,
          ].join('\n')
        : [
            `${user.name} <${user.email}>${user.company ? ` (${user.company})` : ''} asked for a Spider account.`,
            '',
            `Review it in System → Signups: ${this.publicUrl}/system`,
          ].join('\n'),
    });
  }

  /** Fire-and-forget with a catch: an unhandled rejection would kill the process (Node 24). */
  private background(p: Promise<unknown>): void {
    p.catch((err: unknown) =>
      this.logger.error(
        `mail failed: ${err instanceof Error ? err.message : String(err)}`,
      ),
    );
  }
}
