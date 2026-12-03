import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThanOrEqual, Repository } from 'typeorm';
import { MailerService } from '../integrations/mailer.service';
import { DailyMetric } from '../metrics/entities/daily-metric.entity';
import { DimensionMetric } from '../metrics/entities/dimension-metric.entity';
import {
  addDays,
  aggregate,
  daysBetween,
  MetricTotals,
  Period,
  toIsoDate,
} from '../metrics/metrics.math';
import { User } from '../users/entities/user.entity';
import { WorkspaceMember } from '../workspaces/entities/workspace-member.entity';
import { WorkspacesService } from '../workspaces/workspaces.service';
import { OpportunityEvent } from './entities/opportunity-event.entity';
import { Opportunity, OpportunityStatus } from './entities/opportunity.entity';
import {
  computeVerdict,
  readEvidence,
  REMEASURE_LAG_DAYS,
  REMEASURE_RETRY_DAYS,
  RemeasureResult,
  remeasureWindow,
  renderRemeasureNotification,
  statusAfter,
} from './remeasure';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface RemeasureRunResult {
  workspaces: number;
  due: number;
  recovered: number;
  not_recovered: number;
  manual: number;
  postponed: number;
  /** another run claimed the item first */
  duplicate: number;
  failed: number;
  mails_sent: number;
}

export interface RemeasureOutcome {
  result: RemeasureResult;
  status: OpportunityStatus;
  /** false when another run had already processed this (opportunity, date) */
  applied: boolean;
  mails_sent: number;
}

/**
 * MISS-0207: runs the scheduled re-measure of opportunities in `monitoring`. Reads only the
 * metrics Spider already stores (no Search Console call). Each (opportunity, remeasure_at)
 * is claimed with a compare-and-set UPDATE before any event or mail, so a rerun or a
 * restart never processes or mails it twice.
 */
@Injectable()
export class RemeasureService {
  private readonly logger = new Logger(RemeasureService.name);
  private readonly publicUrl: string;

  constructor(
    @InjectRepository(Opportunity)
    private readonly repo: Repository<Opportunity>,
    @InjectRepository(OpportunityEvent)
    private readonly events: Repository<OpportunityEvent>,
    @InjectRepository(DailyMetric)
    private readonly daily: Repository<DailyMetric>,
    @InjectRepository(DimensionMetric)
    private readonly dims: Repository<DimensionMetric>,
    @InjectRepository(WorkspaceMember)
    private readonly members: Repository<WorkspaceMember>,
    private readonly workspaces: WorkspacesService,
    private readonly mailer: MailerService,
    config: ConfigService,
  ) {
    this.publicUrl = (config.get<string>('APP_PUBLIC_URL') ?? '').replace(
      /\/$/,
      '',
    );
  }

  /** Cron entry point: every workspace, one at a time; one failing tenant never stops the rest. */
  async runDue(now = new Date()): Promise<RemeasureRunResult> {
    const total: RemeasureRunResult = {
      workspaces: 0,
      due: 0,
      recovered: 0,
      not_recovered: 0,
      manual: 0,
      postponed: 0,
      duplicate: 0,
      failed: 0,
      mails_sent: 0,
    };
    for (const ws of await this.workspaces.all()) {
      total.workspaces += 1;
      try {
        await this.workspaces.runAs(ws.id, () => this.runWorkspace(now, total));
      } catch (err) {
        this.logger.warn(
          `re-measure (workspace ${ws.slug}): ${(err as Error).message}`,
        );
      }
    }
    return total;
  }

  /** Due items of the current workspace (must run inside a request or `runAs()` scope). */
  private async runWorkspace(
    now: Date,
    total: RemeasureRunResult,
  ): Promise<void> {
    const wsId = this.workspaces.currentId();
    const due = await this.repo.find({
      where: {
        workspace_id: wsId,
        status: 'monitoring',
        remeasure_at: LessThanOrEqual(toIsoDate(now)),
      },
      relations: { property: true },
      order: { id: 'ASC' },
    });
    for (const opp of due) {
      if (opp.workspace_id !== wsId) continue;
      total.due += 1;
      try {
        const out = await this.apply(opp, now, null);
        if (!out.applied) total.duplicate += 1;
        else if (out.result.verdict === 'insufficient_data')
          total.postponed += 1;
        else total[out.result.verdict] += 1;
        total.mails_sent += out.mails_sent;
      } catch (err) {
        total.failed += 1;
        this.logger.warn(
          `re-measure opportunity ${opp.id}: ${(err as Error).message}`,
        );
      }
    }
  }

  /** "Re-measure now" of one item of the current workspace. Same computation as the cron. */
  async runOne(
    id: number,
    userId: number,
    now = new Date(),
  ): Promise<RemeasureOutcome> {
    const opp = await this.repo.findOne({
      where: { id, workspace_id: this.workspaces.currentId() },
      relations: { property: true },
    });
    if (!opp) throw new NotFoundException('Opportunity not found');
    if (opp.status !== 'monitoring' || !opp.remeasure_at) {
      throw new BadRequestException(
        'Set the status to "Monitoring" before running a re-measure',
      );
    }
    return this.apply(opp, now, userId);
  }

  /** Read-only: what a re-measure of `opp` says today. */
  async measure(opp: Opportunity, now: Date, manual: boolean) {
    if (!opp.remeasure_at) throw new BadRequestException('No re-measure date');
    const evidence = safeParse(opp.evidence);
    const ev = readEvidence(evidence);
    const window = remeasureWindow(opp.remeasure_at, ev.windowDays);
    // data is trusted up to today − 3; a failed sync can leave it further behind
    const lagEnd = addDays(toIsoDate(now), -REMEASURE_LAG_DAYS);
    const dataEnd = await this.lastDataDate(opp.property_id);
    const through = [window.end, lagEnd, dataEnd ?? '0000-00-00'].sort()[0];
    const available: Period | null =
      through >= window.start ? { start: window.start, end: through } : null;
    const daysAvailable = available ? daysBetween(available) : 0;
    const complete = daysAvailable >= ev.windowDays;
    const totals = available ? await this.totals(opp, available) : null;
    const verdict = computeVerdict(
      opp.rule,
      evidence,
      complete ? totals : null,
    );
    const result: RemeasureResult = {
      verdict: verdict.verdict,
      summary:
        verdict.verdict === 'insufficient_data'
          ? `Only ${daysAvailable} of the ${ev.windowDays} days of the new window (${window.start} to ${window.end}) have data yet. Search Console data arrives about ${REMEASURE_LAG_DAYS} days late.`
          : verdict.summary,
      rule: opp.rule,
      target: verdict.target,
      baseline: { period: ev.baselinePeriod, totals: ev.baselineTotals },
      flagged: { period: ev.flaggedPeriod, totals: ev.flaggedTotals },
      after: {
        period: window,
        days_available: daysAvailable,
        window_days: ev.windowDays,
        totals,
      },
      remeasure_at: opp.remeasure_at,
      measured_at: now.toISOString(),
      manual,
    };
    return result;
  }

  /**
   * Measure, then claim the item: the UPDATE only matches while the row is still in
   * `monitoring` with the same `remeasure_at`. Events and mail follow a won claim only.
   */
  private async apply(
    opp: Opportunity,
    now: Date,
    userId: number | null,
  ): Promise<RemeasureOutcome> {
    const manual = userId !== null;
    const result = await this.measure(opp, now, manual);
    const due = opp.remeasure_at as string;
    const incomplete = result.verdict === 'insufficient_data';
    const status = statusAfter(result.verdict);
    // an early manual run keeps the planned date; a due one without data is tried again later
    const nextAt = !incomplete
      ? null
      : due <= toIsoDate(now)
        ? addDays(toIsoDate(now), REMEASURE_RETRY_DAYS)
        : due;

    const claim = await this.repo
      .createQueryBuilder()
      .update(Opportunity)
      .set({
        status,
        remeasure_at: nextAt,
        remeasure_result: JSON.stringify(result),
        ...(status === 'done' ? { completed_at: now } : {}),
      })
      .where('id = :id', { id: opp.id })
      .andWhere('workspace_id = :ws', { ws: opp.workspace_id })
      .andWhere("status = 'monitoring'")
      .andWhere('remeasure_at = :due', { due })
      .execute();
    if (!claim.affected) {
      return { result, status: opp.status, applied: false, mails_sent: 0 };
    }

    await this.log(opp.id, userId, 'remeasured', {
      verdict: result.verdict,
      summary: result.summary,
      manual,
      window: result.after.period,
      ...(nextAt && nextAt !== due ? { next_remeasure_at: nextAt } : {}),
    });
    if (status !== 'monitoring') {
      await this.log(opp.id, userId, 'status', {
        from: 'monitoring',
        to: status,
        reason: `re-measure: ${result.verdict.replace(/_/g, ' ')}`,
      });
    }
    let mails = 0;
    // nothing to tell anyone while the data is still arriving
    if (!incomplete) mails = await this.notify(opp, result, status);
    this.logger.log(
      `re-measure opportunity ${opp.id}: ${result.verdict} → ${status}${manual ? ' (manual)' : ''}, ${mails} mail(s)`,
    );
    return { result, status, applied: true, mails_sent: mails };
  }

  /** Last day the property has stored Search Console data for. */
  private async lastDataDate(propertyId: number): Promise<string | null> {
    const row = await this.daily
      .createQueryBuilder('d')
      .select('MAX(d.date)', 'max')
      .where('d.property_id = :id', { id: propertyId })
      .getRawOne<{ max: string | Date | null }>();
    if (!row?.max) return null;
    return row.max instanceof Date
      ? toIsoDate(row.max)
      : String(row.max).slice(0, 10);
  }

  private async totals(opp: Opportunity, p: Period): Promise<MetricTotals> {
    if (opp.subject === 'property') {
      const rows = await this.daily
        .createQueryBuilder('d')
        .where('d.property_id = :id', { id: opp.property_id })
        .andWhere('d.date BETWEEN :start AND :end', p)
        .getMany();
      return aggregate(rows);
    }
    const rows = await this.dims
      .createQueryBuilder('m')
      .where('m.property_id = :id', { id: opp.property_id })
      .andWhere('m.dimension = :dim', { dim: opp.subject })
      .andWhere('m.key_text = :key', { key: opp.key_text })
      .andWhere('m.date BETWEEN :start AND :end', p)
      .getMany();
    return aggregate(
      rows.map((r) => ({
        date: r.date,
        clicks: r.clicks,
        impressions: r.impressions,
        position: r.position,
      })),
    );
  }

  /** The assignee when there is a usable one; the workspace admins otherwise. */
  async recipients(opp: Opportunity): Promise<User[]> {
    const rows = await this.members.find({
      where: { workspace_id: opp.workspace_id },
      relations: { user: true },
      order: { id: 'ASC' },
    });
    const seen = new Set<string>();
    const usable = rows
      .filter((m) => m.workspace_id === opp.workspace_id)
      .map((m) => m.user)
      .filter((u): u is User => {
        if (!u || !u.is_active || u.approval_status !== 'approved')
          return false;
        const email = (u.email ?? '').trim().toLowerCase();
        if (!EMAIL.test(email) || seen.has(email)) return false;
        seen.add(email);
        return true;
      });
    const assignee = usable.filter((u) => u.id === opp.assignee_id);
    return assignee.length
      ? assignee
      : usable.filter((u) => u.role === 'admin');
  }

  private async notify(
    opp: Opportunity,
    result: RemeasureResult,
    status: OpportunityStatus,
  ): Promise<number> {
    let sent = 0;
    try {
      const [ws, recipients] = await Promise.all([
        this.workspaces.get(opp.workspace_id),
        this.recipients(opp),
      ]);
      if (!recipients.length) return 0;
      const { subject, text } = renderRemeasureNotification({
        id: opp.id,
        title: opp.title,
        property_name:
          opp.property?.display_name ?? `Property ${opp.property_id}`,
        rule: opp.rule,
        priority: opp.priority,
        key_text: opp.key_text,
        workspace_name: ws.name,
        result,
        new_status: status,
        publicUrl: this.publicUrl,
      });
      for (const user of recipients) {
        try {
          const res = await this.mailer.send({
            to: [user.email],
            subject,
            text,
          });
          if (!res.skipped) sent += 1;
        } catch (err) {
          this.logger.warn(
            `re-measure mail for opportunity ${opp.id} to user ${user.id}: ${(err as Error).message}`,
          );
        }
      }
    } catch (err) {
      this.logger.warn(
        `re-measure mail for opportunity ${opp.id}: ${(err as Error).message}`,
      );
    }
    return sent;
  }

  private async log(
    opportunityId: number,
    userId: number | null,
    type: 'remeasured' | 'status',
    payload: Record<string, unknown>,
  ): Promise<void> {
    await this.events.save(
      this.events.create({
        opportunity_id: opportunityId,
        user_id: userId,
        type,
        payload: JSON.stringify(payload),
      }),
    );
  }
}

function safeParse(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}
