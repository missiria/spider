import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import {
  Brackets,
  DataSource,
  EntityManager,
  In,
  MoreThan,
  Repository,
} from 'typeorm';
import { AuthUser } from '../auth/jwt.strategy';
import { MailerService } from '../integrations/mailer.service';
import { Property } from '../properties/entities/property.entity';
import {
  PropertiesService,
  displayNameFor,
} from '../properties/properties.service';
import { User } from '../users/entities/user.entity';
import { Workspace } from '../workspaces/entities/workspace.entity';
import { WorkspacesService } from '../workspaces/workspaces.service';
import {
  PropertyTransferEvent,
  TransferEventType,
} from './entities/property-transfer-event.entity';
import {
  PropertyTransfer,
  TransferStatus,
} from './entities/property-transfer.entity';
import {
  TRANSFER_MAILS_PER_HOUR,
  TRANSFER_TTL_MS,
  hashTransferCode,
  maskEmail,
  newTransferCode,
  normalizeEmail,
  stripPropertyFromAlertConfig,
} from './transfer-rules';

/** Machine-readable reason in every refusal, so the web app can show the right state. */
export type TransferProblem =
  | 'invalid_code'
  | 'expired'
  | 'cancelled'
  | 'already_completed'
  | 'wrong_account'
  | 'not_admin'
  | 'no_workspace'
  | 'owner_changed'
  | 'locked'
  | 'duplicate_site'
  | 'same_workspace';

function refuse(
  status: HttpStatus,
  code: TransferProblem,
  message: string,
  extra: Record<string, unknown> = {},
): HttpException {
  return new HttpException(
    { statusCode: status, code, message, ...extra },
    status,
  );
}

/** Carries the transfer id out of a rolled-back transaction so the refusal is audited. */
class Rejection extends Error {
  constructor(
    readonly transferId: number | null,
    readonly propertyId: number | null,
    readonly reason: TransferProblem,
    readonly http: HttpException,
  ) {
    super(reason);
  }
}

interface TransferRow {
  id: number;
  property_id: number;
  site_url: string;
  source_workspace_id: number;
  initiated_by: number;
  recipient_email: string;
  recipient_user_id: number | null;
  destination_workspace_id: number | null;
  status: TransferStatus;
  expires_at: Date;
}

export interface TransferView {
  id: number;
  direction: 'outgoing' | 'incoming';
  property_id: number;
  site_url: string;
  display_name: string;
  sender_workspace: string | null;
  sender_name: string | null;
  recipient_email: string;
  destination_workspace: string | null;
  status: TransferStatus;
  delivery_status: PropertyTransfer['delivery_status'];
  delivery_error: string | null;
  expires_at: Date;
  created_at: Date;
  completed_at: Date | null;
  cancelled_at: Date | null;
}

/**
 * Property ownership transfer between Spider accounts (MISS-0204, ADR-0010).
 *
 * Ownership is `properties.workspace_id` and nothing else, and every request re-reads the
 * caller's workspace from the database, so moving that column (with the per-workspace copies
 * below) is what hands the property over and what cuts off the seller. The seller keeps the
 * property until a signed-in recipient whose approved address is the invited one accepts
 * in Spider or presents the live email code; every condition is re-checked under row locks.
 *
 * Google: a property read through the seller's own Google connection (ADR-0014) is detached from
 * it by the move, so the seller's access is never handed over. Access is re-checked afterwards
 * with the shared service account (ADR-0002).
 */
@Injectable()
export class TransfersService {
  private readonly logger = new Logger('Transfers');
  private readonly publicUrl: string;

  constructor(
    @InjectRepository(PropertyTransfer)
    private readonly transfers: Repository<PropertyTransfer>,
    @InjectRepository(PropertyTransferEvent)
    private readonly events: Repository<PropertyTransferEvent>,
    @InjectRepository(Property)
    private readonly propertyRepo: Repository<Property>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Workspace)
    private readonly workspaceRepo: Repository<Workspace>,
    private readonly properties: PropertiesService,
    private readonly workspaces: WorkspacesService,
    private readonly mailer: MailerService,
    private readonly ds: DataSource,
    config: ConfigService,
  ) {
    this.publicUrl = (config.get<string>('APP_PUBLIC_URL') ?? '').replace(
      /\/+$/,
      '',
    );
  }

  // ---- seller side -----------------------------------------------------------

  /** Transfer state of one property of the caller's workspace (for the property page). */
  async stateFor(propertyId: number) {
    const property = await this.properties.get(propertyId);
    await this.expireFor(property.id);
    const pending = await this.transfers.findOne({
      where: { property_id: property.id, status: 'pending' },
    });
    return {
      property_id: property.id,
      unlocked_at: property.transfer_unlocked_at,
      transfer: pending ? (await this.views([pending], 'outgoing'))[0] : null,
    };
  }

  async unlock(propertyId: number, actor: AuthUser) {
    const property = await this.properties.get(propertyId);
    if (!property.transfer_unlocked_at) {
      await this.propertyRepo.update(
        { id: property.id, workspace_id: property.workspace_id },
        { transfer_unlocked_at: new Date() },
      );
      await this.audit(property.id, null, 'unlocked', actor.userId);
      this.logger.log(`unlock property=${property.id} user=${actor.userId}`);
    }
    return this.stateFor(property.id);
  }

  /** Relock: cancels the pending invitation (its code dies) and makes the property normal again. */
  async lock(propertyId: number, actor: AuthUser) {
    const property = await this.properties.get(propertyId);
    await this.cancelPendingOf(property.id, actor.userId);
    if (property.transfer_unlocked_at) {
      await this.propertyRepo.update(
        { id: property.id, workspace_id: property.workspace_id },
        { transfer_unlocked_at: null },
      );
      await this.audit(property.id, null, 'relocked', actor.userId);
      this.logger.log(`relock property=${property.id} user=${actor.userId}`);
    }
    return this.stateFor(property.id);
  }

  async invite(
    propertyId: number,
    rawEmail: string,
    rawConfirm: string,
    actor: AuthUser,
  ) {
    const property = await this.properties.get(propertyId);
    const email = normalizeEmail(rawEmail);
    if (email !== normalizeEmail(rawConfirm)) {
      throw new BadRequestException('The two email addresses do not match');
    }
    if (!property.transfer_unlocked_at) {
      throw refuse(
        HttpStatus.CONFLICT,
        'locked',
        'Unlock the property for transfer before inviting a new owner',
      );
    }
    const sender = await this.users.findOneOrFail({
      where: { id: actor.userId },
    });
    if (email === normalizeEmail(sender.email)) {
      throw new BadRequestException(
        'You cannot transfer a property to yourself',
      );
    }
    const existing = await this.users.findOne({ where: { email } });
    if (
      existing &&
      (await this.workspaces.isMember(property.workspace_id, existing.id))
    ) {
      throw refuse(
        HttpStatus.CONFLICT,
        'same_workspace',
        'This person is already a member of your workspace: the property is already theirs to use',
      );
    }
    await this.expireFor(property.id);
    if (
      await this.transfers.count({
        where: { property_id: property.id, status: 'pending' },
      })
    ) {
      throw new ConflictException(
        'A transfer is already pending for this property. Cancel it or resend it instead.',
      );
    }
    const code = newTransferCode();
    let transfer: PropertyTransfer;
    try {
      transfer = await this.transfers.save(
        this.transfers.create({
          property_id: property.id,
          site_url: property.site_url,
          source_workspace_id: property.workspace_id,
          initiated_by: actor.userId,
          recipient_email: email,
          code_hash: hashTransferCode(code),
          status: 'pending',
          delivery_status: 'skipped',
          expires_at: new Date(Date.now() + TRANSFER_TTL_MS),
        }),
      );
    } catch (err) {
      // two invites at once: the unique `active_property_id` lets only one through
      if ((err as { code?: string }).code === 'ER_DUP_ENTRY') {
        throw new ConflictException(
          'A transfer is already pending for this property',
        );
      }
      throw err;
    }
    await this.audit(property.id, transfer.id, 'invited', actor.userId, {
      recipient: maskEmail(email),
    });
    this.logger.log(
      `invite transfer=${transfer.id} property=${property.id} user=${actor.userId}`,
    );
    await this.deliver(transfer, code, sender);
    return this.stateFor(property.id);
  }

  /** New code + new mail: the previous code stops working at once. */
  async resend(transferId: number, actor: AuthUser) {
    const transfer = await this.outgoingPending(transferId);
    const recent = await this.events.count({
      where: {
        transfer_id: transfer.id,
        type: In(['invited', 'resent']),
        created_at: MoreThan(new Date(Date.now() - 60 * 60_000)),
      },
    });
    if (recent >= TRANSFER_MAILS_PER_HOUR) {
      throw new HttpException(
        'Too many invitations for this transfer in the last hour. Try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const code = newTransferCode();
    await this.transfers.update(
      { id: transfer.id, status: 'pending' },
      {
        code_hash: hashTransferCode(code),
        expires_at: new Date(Date.now() + TRANSFER_TTL_MS),
      },
    );
    await this.audit(transfer.property_id, transfer.id, 'resent', actor.userId);
    const sender = await this.users.findOneOrFail({
      where: { id: actor.userId },
    });
    const fresh = await this.transfers.findOneOrFail({
      where: { id: transfer.id },
    });
    await this.deliver(fresh, code, sender);
    return this.stateFor(transfer.property_id);
  }

  /** Cancel the invitation; the property stays unlocked so a new one can be sent. */
  async cancel(transferId: number, actor: AuthUser) {
    const transfer = await this.outgoingPending(transferId);
    await this.cancelPendingOf(transfer.property_id, actor.userId);
    return this.stateFor(transfer.property_id);
  }

  async list(direction: 'outgoing' | 'incoming', actor: AuthUser) {
    await this.expireDue();
    const wsId = this.workspaces.currentId();
    if (direction === 'outgoing') {
      const rows = await this.transfers.find({
        where: { source_workspace_id: wsId },
        order: { created_at: 'DESC' },
        take: 200,
      });
      return this.views(rows, 'outgoing');
    }
    const me = await this.users.findOneOrFail({ where: { id: actor.userId } });
    const rows = await this.transfers
      .createQueryBuilder('t')
      .where(
        new Brackets((q) =>
          q
            .where('t.recipient_email = :email', {
              email: normalizeEmail(me.email),
            })
            .orWhere('t.destination_workspace_id = :ws', { ws: wsId }),
        ),
      )
      // a transfer the caller's own workspace sends is outgoing, not incoming
      .andWhere('t.source_workspace_id <> :ws', { ws: wsId })
      .orderBy('t.created_at', 'DESC')
      .take(200)
      .getMany();
    // the recipient sees pending/completed (and why one stopped), never another inbox's rows
    return this.views(rows, 'incoming');
  }

  /** Audit trail for the source, destination, or invited recipient. */
  async history(transferId: number, actor: AuthUser) {
    const wsId = this.workspaces.currentId();
    const t = await this.transfers.findOne({ where: { id: transferId } });
    const me = await this.users.findOne({ where: { id: actor.userId } });
    const invited = t?.recipient_email === normalizeEmail(me?.email ?? '');
    if (
      !t ||
      (t.source_workspace_id !== wsId &&
        t.destination_workspace_id !== wsId &&
        !invited)
    ) {
      throw new NotFoundException('Transfer not found');
    }
    const rows = await this.events.find({
      where: { transfer_id: t.id },
      order: { created_at: 'ASC', id: 'ASC' },
    });
    const actors = [
      ...new Set(
        rows.map((r) => r.actor_user_id).filter((v): v is number => v != null),
      ),
    ];
    const names = new Map(
      (actors.length
        ? await this.users.find({ where: { id: In(actors) } })
        : []
      ).map((u) => [u.id, u.name]),
    );
    return rows.map((r) => ({
      id: r.id,
      type: r.type,
      actor:
        r.actor_user_id != null ? (names.get(r.actor_user_id) ?? null) : null,
      reason: r.meta
        ? ((JSON.parse(r.meta) as { reason?: string; delivery?: string })
            .reason ??
          (JSON.parse(r.meta) as { delivery?: string }).delivery ??
          null)
        : null,
      created_at: r.created_at,
    }));
  }

  // ---- recipient side ----------------------------------------------------------

  /**
   * What the accept page shows. Wrong account and unknown codes are refusals; everything
   * else answers 200 with a `state` the page renders (ready, expired, cancelled, completed…).
   */
  async preview(code: string, actor: AuthUser) {
    const transfer = await this.byCode(code);
    if (!transfer) {
      throw refuse(
        HttpStatus.NOT_FOUND,
        'invalid_code',
        'This transfer link is not valid. It may have been replaced by a newer invitation.',
      );
    }
    const me = await this.users.findOneOrFail({ where: { id: actor.userId } });
    if (normalizeEmail(me.email) !== transfer.recipient_email) {
      throw refuse(
        HttpStatus.FORBIDDEN,
        'wrong_account',
        `This invitation is for another email address (${maskEmail(transfer.recipient_email)}). Sign in with that account to accept it.`,
        {
          invited: maskEmail(transfer.recipient_email),
          signed_in_as: me.email,
        },
      );
    }
    return this.previewForRecipient(transfer, me);
  }

  /** The invitation is already in this user's inbox; no mail code is needed to review it. */
  async previewById(transferId: number, actor: AuthUser) {
    const transfer = await this.transfers.findOne({
      where: { id: transferId },
    });
    const me = await this.users.findOne({ where: { id: actor.userId } });
    if (
      !transfer ||
      !me ||
      !me.is_active ||
      me.approval_status !== 'approved' ||
      normalizeEmail(me.email) !== transfer.recipient_email
    ) {
      throw new NotFoundException('Transfer not found');
    }
    return this.previewForRecipient(transfer, me);
  }

  private async previewForRecipient(transfer: PropertyTransfer, me: User) {
    const [view] = await this.views([transfer], 'incoming');
    let state: 'ready' | TransferProblem | 'completed' = 'ready';
    if (transfer.status === 'completed') {
      state =
        transfer.recipient_user_id === me.id
          ? 'completed'
          : 'already_completed';
    } else if (transfer.status === 'cancelled') state = 'cancelled';
    else if (transfer.status === 'expired' || transfer.expires_at <= new Date())
      state = 'expired';
    else {
      const blocker = await this.destinationBlocker(transfer, me);
      if (blocker) state = blocker;
    }
    return {
      transfer: view,
      state,
      destination_workspace: await this.workspaceName(
        await this.workspaces.workspaceIdFor(me.id),
      ),
      google_note:
        'Search Console access in Spider goes through Spider’s service account, so the data keeps syncing after the transfer. Spider ownership does not change who owns the site in Google Search Console, Google Analytics or at the domain registrar: ask the seller to add you there separately.',
    };
  }

  /**
   * The ownership change. One transaction, rows locked in a fixed order (transfer, property),
   * every condition re-checked inside it. A second call for the same completed transfer by
   * the same recipient returns the same result (idempotent retry); concurrent calls serialize
   * on the transfer row lock, so the property moves exactly once.
   */
  async accept(code: string, actor: AuthUser) {
    return this.acceptWithLookup({ hash: hashTransferCode(code) }, actor);
  }

  async acceptById(transferId: number, actor: AuthUser) {
    return this.acceptWithLookup({ id: transferId }, actor);
  }

  private async acceptWithLookup(
    lookup: { hash?: string; id?: number },
    actor: AuthUser,
  ) {
    try {
      const result = await this.ds.transaction((m) =>
        this.acceptInTx(m, lookup, actor),
      );
      if (result.alreadyDone) return result.response;
      this.logger.log(
        `completed transfer=${result.transfer.id} property=${result.transfer.property_id} from=${result.transfer.source_workspace_id} to=${result.destination}`,
      );
      this.afterCompletion(result.transfer, result.destination, actor.userId);
      return result.response;
    } catch (err) {
      if (err instanceof Rejection) {
        if (err.transferId && err.propertyId) {
          await this.audit(
            err.propertyId,
            err.transferId,
            'accept_rejected',
            actor.userId,
            { reason: err.reason },
          ).catch(() => undefined);
        }
        this.logger.warn(
          `accept refused reason=${err.reason} transfer=${err.transferId ?? '-'} user=${actor.userId}`,
        );
        throw err.http;
      }
      throw err;
    }
  }

  // ---- signup integration --------------------------------------------------

  /** A live invitation exists for this address (lets its verified signup skip approval). */
  async hasLiveInviteFor(rawEmail: string): Promise<boolean> {
    return (
      (await this.transfers.count({
        where: {
          recipient_email: normalizeEmail(rawEmail),
          status: 'pending',
          expires_at: MoreThan(new Date()),
        },
      })) > 0
    );
  }

  // ---- expiry --------------------------------------------------------------------

  @Cron('17 * * * *')
  async expireDue(): Promise<void> {
    const due = await this.transfers
      .createQueryBuilder('t')
      .where("t.status = 'pending' AND t.expires_at <= :now", {
        now: new Date(),
      })
      .getMany();
    for (const t of due) await this.expireOne(t);
  }

  // ---- internals -------------------------------------------------------------------

  private async acceptInTx(
    m: EntityManager,
    lookup: { hash?: string; id?: number },
    actor: AuthUser,
  ) {
    const [t] = (await m.query(
      lookup.id != null
        ? 'SELECT * FROM property_transfers WHERE id = ? FOR UPDATE'
        : 'SELECT * FROM property_transfers WHERE code_hash = ? FOR UPDATE',
      [lookup.id ?? lookup.hash],
    )) as TransferRow[];
    if (!t) {
      if (lookup.id != null) throw new NotFoundException('Transfer not found');
      throw new Rejection(
        null,
        null,
        'invalid_code',
        refuse(
          HttpStatus.NOT_FOUND,
          'invalid_code',
          'This transfer code is not valid. It may have been replaced by a newer invitation.',
        ),
      );
    }
    const reject = (reason: TransferProblem, http: HttpException): Rejection =>
      new Rejection(t.id, t.property_id, reason, http);
    const me = await m.findOne(User, { where: { id: actor.userId } });
    if (!me || !me.is_active || me.approval_status !== 'approved') {
      throw reject(
        'wrong_account',
        new ForbiddenException('Account not active'),
      );
    }
    if (normalizeEmail(me.email) !== t.recipient_email) {
      if (lookup.id != null) throw new NotFoundException('Transfer not found');
      throw reject(
        'wrong_account',
        refuse(
          HttpStatus.FORBIDDEN,
          'wrong_account',
          `This invitation is for another email address (${maskEmail(t.recipient_email)}).`,
          { invited: maskEmail(t.recipient_email), signed_in_as: me.email },
        ),
      );
    }
    if (t.status === 'completed') {
      if (t.recipient_user_id === me.id) {
        return {
          alreadyDone: true as const,
          response: {
            status: 'completed' as const,
            property_id: t.property_id,
            transfer_id: t.id,
          },
        };
      }
      throw reject(
        'already_completed',
        refuse(
          HttpStatus.GONE,
          'already_completed',
          'This transfer is already complete.',
        ),
      );
    }
    if (t.status === 'cancelled') {
      throw reject(
        'cancelled',
        refuse(
          HttpStatus.GONE,
          'cancelled',
          'The owner cancelled this transfer.',
        ),
      );
    }
    if (t.status === 'expired' || new Date(t.expires_at) <= new Date()) {
      throw reject(
        'expired',
        refuse(
          HttpStatus.GONE,
          'expired',
          'This transfer invitation has expired. Ask the owner to send a new one.',
        ),
      );
    }
    const [p] = (await m.query(
      'SELECT id, workspace_id, site_url, transfer_unlocked_at FROM properties WHERE id = ? FOR UPDATE',
      [t.property_id],
    )) as {
      id: number;
      workspace_id: number;
      site_url: string;
      transfer_unlocked_at: Date | null;
    }[];
    if (!p || p.workspace_id !== t.source_workspace_id) {
      throw reject(
        'owner_changed',
        refuse(
          HttpStatus.CONFLICT,
          'owner_changed',
          'The property is no longer owned by the account that invited you.',
        ),
      );
    }
    if (!p.transfer_unlocked_at) {
      throw reject(
        'locked',
        refuse(
          HttpStatus.CONFLICT,
          'locked',
          'The owner locked this property again.',
        ),
      );
    }
    const blocker = await this.destinationBlocker(t, me, m);
    const dest = await this.workspaces.workspaceIdFor(me.id);
    if (blocker || !dest) {
      const reason = blocker ?? 'no_workspace';
      throw reject(reason, this.blockerHttp(reason));
    }

    // ---- the move -----------------------------------------------------------
    // the seller's Google connection never moves with it (MISS-0090): access is re-checked
    // with the service account, or the new owner connects their own Google account
    await m.query(
      'UPDATE properties SET workspace_id = ?, transfer_unlocked_at = NULL, google_connection_id = NULL WHERE id = ?',
      [dest, p.id],
    );
    // findings follow the property; assignees were people of the old account
    await m.query(
      'UPDATE opportunities SET workspace_id = ?, assignee_id = NULL WHERE property_id = ?',
      [dest, p.id],
    );
    // property reports are its history: they move; their mail schedules (the seller's
    // recipients) do not
    await m.query(
      'DELETE s FROM report_schedules s JOIN reports r ON r.id = s.report_id WHERE r.property_id = ? AND r.workspace_id = ?',
      [p.id, t.source_workspace_id],
    );
    await m.query(
      'UPDATE reports SET workspace_id = ? WHERE property_id = ? AND workspace_id = ?',
      [dest, p.id, t.source_workspace_id],
    );
    // saved views belong to the seller's users
    await m.query('DELETE FROM saved_views WHERE property_id = ?', [p.id]);
    // the seller's alert rules stop watching it
    const rules = (await m.query(
      'SELECT id, config FROM alert_rules WHERE workspace_id = ? FOR UPDATE',
      [t.source_workspace_id],
    )) as { id: number; config: string }[];
    for (const r of rules) {
      const next = stripPropertyFromAlertConfig(r.config, p.id);
      if (next) {
        await m.query('UPDATE alert_rules SET config = ? WHERE id = ?', [
          next,
          r.id,
        ]);
      }
    }
    await m.query(
      "UPDATE property_transfers SET status = 'completed', completed_at = ?, recipient_user_id = ?, destination_workspace_id = ? WHERE id = ? AND status = 'pending'",
      [new Date(), me.id, dest, t.id],
    );
    await m.insert(PropertyTransferEvent, {
      property_id: p.id,
      transfer_id: t.id,
      type: 'completed',
      actor_user_id: me.id,
      meta: JSON.stringify({ from: t.source_workspace_id, to: dest }),
    });
    return {
      alreadyDone: false as const,
      transfer: t,
      destination: dest,
      response: {
        status: 'completed' as const,
        property_id: p.id,
        transfer_id: t.id,
      },
    };
  }

  /** Why the recipient's account cannot receive the property right now, or null. */
  private async destinationBlocker(
    t: Pick<TransferRow, 'source_workspace_id' | 'site_url' | 'property_id'>,
    me: User,
    m: EntityManager = this.ds.manager,
  ): Promise<TransferProblem | null> {
    const dest = await this.workspaces.workspaceIdFor(me.id);
    if (!dest) return 'no_workspace';
    if (dest === t.source_workspace_id) return 'same_workspace';
    if (me.role !== 'admin') return 'not_admin';
    const dup = (await m.query(
      'SELECT id FROM properties WHERE workspace_id = ? AND site_url = ? AND id <> ? LIMIT 1',
      [dest, t.site_url, t.property_id],
    )) as unknown[];
    if (dup.length) return 'duplicate_site';
    // Spider has no plans or property limits yet; a capacity check belongs here when it does.
    return null;
  }

  private blockerHttp(reason: TransferProblem): HttpException {
    switch (reason) {
      case 'not_admin':
        return refuse(
          HttpStatus.FORBIDDEN,
          'not_admin',
          'Only an admin of your workspace can accept a property transfer.',
        );
      case 'duplicate_site':
        return refuse(
          HttpStatus.CONFLICT,
          'duplicate_site',
          'Your workspace already has this site. Remove it there first, then accept again.',
        );
      case 'same_workspace':
        return refuse(
          HttpStatus.CONFLICT,
          'same_workspace',
          'This property already belongs to your workspace.',
        );
      default:
        return refuse(
          HttpStatus.FORBIDDEN,
          'no_workspace',
          'Your account has no workspace yet.',
        );
    }
  }

  /** Post-commit, best effort: re-check Google access for the new owner and tell both sides. */
  private afterCompletion(t: TransferRow, dest: number, recipientId: number) {
    const run = async () => {
      const property = await this.propertyRepo.findOne({
        where: { id: t.property_id, workspace_id: dest },
      });
      if (property) {
        await this.workspaces
          .runAs(dest, () => this.properties.checkAccess(property))
          .catch((err: unknown) =>
            this.logger.warn(
              `post-transfer check property=${property.id}: ${(err as Error).message}`,
            ),
          );
      }
      const [seller, buyer] = await Promise.all([
        this.users.findOne({ where: { id: t.initiated_by } }),
        this.users.findOne({ where: { id: recipientId } }),
      ]);
      const site = displayNameFor(t.site_url);
      if (seller) {
        await this.mailer.send({
          to: [seller.email],
          subject: `Transfer complete: ${site}`,
          text: [
            `Hi ${seller.name},`,
            '',
            `${site} has been transferred to ${buyer?.email ?? t.recipient_email}. It no longer appears in your Spider account, and your workspace no longer has access to it.`,
            '',
            `Transfer history: ${this.publicUrl}/transfers`,
          ].join('\n'),
        });
      }
      if (buyer) {
        await this.mailer.send({
          to: [buyer.email],
          subject: `${site} is now in your Spider account`,
          text: [
            `Hi ${buyer.name},`,
            '',
            `The transfer of ${site} is complete. Its history in Spider came with it:`,
            `${this.publicUrl}/properties/${t.property_id}`,
            '',
            'Search Console and Google Analytics ownership did not change: ask the previous owner to add you there.',
          ].join('\n'),
        });
      }
    };
    run().catch((err: unknown) =>
      this.logger.error(
        `post-transfer tasks transfer=${t.id}: ${err instanceof Error ? err.message : String(err)}`,
      ),
    );
  }

  /** Sends the invitation and records whether it left. Never logs the code. */
  private async deliver(
    transfer: PropertyTransfer,
    code: string,
    sender: User,
  ) {
    const ws = await this.workspaceName(transfer.source_workspace_id);
    const site = displayNameFor(transfer.site_url);
    const link = `${this.publicUrl}/transfers/accept?code=${code}`;
    const until = transfer.expires_at.toUTCString();
    let delivery: PropertyTransfer['delivery_status'] = 'sent';
    let error: string | null = null;
    try {
      const res = await this.mailer.send({
        to: [transfer.recipient_email],
        subject: `${sender.name} wants to transfer ${site} to you on Spider`,
        text: [
          'Hello,',
          '',
          `${sender.name}${ws ? ` (${ws})` : ''} wants to transfer the Spider property ${transfer.site_url}, with its search history in Spider, to your Spider account.`,
          '',
          `Review and accept it here (valid until ${until}):`,
          link,
          '',
          `Transfer code: ${code}`,
          '',
          `A Spider account using this address (${transfer.recipient_email}) is required. No account yet? Use "Create account" on that page with this same address; the invitation waits for you.`,
          '',
          'Nothing changes until you accept. Spider ownership does not change who owns the site in Google Search Console, Google Analytics or at the domain registrar.',
          'If you were not expecting this, ignore this email.',
        ].join('\n'),
      });
      if (res.skipped) {
        delivery = 'skipped';
        error = 'Email is not configured on this server';
      }
    } catch (err) {
      delivery = 'failed';
      error = (err instanceof Error ? err.message : String(err)).slice(0, 250);
      this.logger.warn(`invite mail failed transfer=${transfer.id}`);
    }
    await this.transfers.update(
      { id: transfer.id },
      { delivery_status: delivery, delivery_error: error },
    );
    if (delivery !== 'sent') {
      await this.audit(
        transfer.property_id,
        transfer.id,
        'delivery_failed',
        null,
        {
          delivery,
        },
      );
    }
  }

  private async outgoingPending(transferId: number): Promise<PropertyTransfer> {
    const wsId = this.workspaces.currentId();
    const t = await this.transfers.findOne({
      where: { id: transferId, source_workspace_id: wsId },
    });
    if (!t) throw new NotFoundException('Transfer not found');
    // the property must still be ours (it is, unless it was transferred or deleted)
    await this.properties.get(t.property_id);
    if (t.status === 'pending' && t.expires_at <= new Date()) {
      await this.expireOne(t);
      t.status = 'expired';
    }
    if (t.status !== 'pending') {
      throw new GoneException(`This transfer is ${t.status}`);
    }
    return t;
  }

  private async cancelPendingOf(propertyId: number, actorId: number) {
    const pending = await this.transfers.find({
      where: { property_id: propertyId, status: 'pending' },
    });
    for (const t of pending) {
      const res = await this.transfers.update(
        { id: t.id, status: 'pending' },
        { status: 'cancelled', cancelled_at: new Date() },
      );
      if (res.affected) {
        await this.audit(propertyId, t.id, 'cancelled', actorId);
        this.logger.log(`cancel transfer=${t.id} user=${actorId}`);
      }
    }
  }

  private async expireFor(propertyId: number) {
    const due = await this.transfers
      .createQueryBuilder('t')
      .where(
        "t.property_id = :id AND t.status = 'pending' AND t.expires_at <= :now",
        { id: propertyId, now: new Date() },
      )
      .getMany();
    for (const t of due) await this.expireOne(t);
  }

  private async expireOne(t: PropertyTransfer) {
    const res = await this.transfers.update(
      { id: t.id, status: 'pending' },
      { status: 'expired' },
    );
    if (res.affected) await this.audit(t.property_id, t.id, 'expired', null);
  }

  private async byCode(code: string): Promise<PropertyTransfer | null> {
    return this.transfers
      .createQueryBuilder('t')
      .where('t.code_hash = :h', { h: hashTransferCode(code) })
      .getOne();
  }

  private async views(
    rows: PropertyTransfer[],
    direction: 'outgoing' | 'incoming',
  ): Promise<TransferView[]> {
    const wsIds = [
      ...new Set(
        rows.flatMap((r) =>
          [r.source_workspace_id, r.destination_workspace_id].filter(
            (v): v is number => v != null,
          ),
        ),
      ),
    ];
    const userIds = [...new Set(rows.map((r) => r.initiated_by))];
    const [wss, senders] = await Promise.all([
      wsIds.length
        ? this.workspaceRepo.find({ where: { id: In(wsIds) } })
        : Promise.resolve([] as Workspace[]),
      userIds.length
        ? this.users.find({ where: { id: In(userIds) } })
        : Promise.resolve([] as User[]),
    ]);
    const wsName = new Map<number, string>(wss.map((w) => [w.id, w.name]));
    const userName = new Map<number, string>(
      senders.map((u) => [u.id, u.name]),
    );
    const now = new Date();
    return rows.map((r) => ({
      id: r.id,
      direction,
      property_id: r.property_id,
      site_url: r.site_url,
      display_name: displayNameFor(r.site_url),
      sender_workspace: wsName.get(r.source_workspace_id) ?? null,
      sender_name: userName.get(r.initiated_by) ?? null,
      recipient_email: r.recipient_email,
      destination_workspace:
        r.destination_workspace_id != null
          ? (wsName.get(r.destination_workspace_id) ?? null)
          : null,
      status:
        r.status === 'pending' && r.expires_at <= now ? 'expired' : r.status,
      delivery_status: r.delivery_status,
      delivery_error: r.delivery_error,
      expires_at: r.expires_at,
      created_at: r.created_at,
      completed_at: r.completed_at,
      cancelled_at: r.cancelled_at,
    }));
  }

  private async workspaceName(id: number | null): Promise<string | null> {
    if (!id) return null;
    return (await this.workspaceRepo.findOne({ where: { id } }))?.name ?? null;
  }

  private async audit(
    propertyId: number,
    transferId: number | null,
    type: TransferEventType,
    actorId: number | null,
    meta?: Record<string, unknown>,
  ) {
    await this.events.insert({
      property_id: propertyId,
      transfer_id: transferId,
      type,
      actor_user_id: actorId,
      meta: meta ? JSON.stringify(meta) : null,
    });
  }
}
