import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { In, QueryFailedError, Repository } from 'typeorm';
import { GscService } from '../gsc/gsc.service';
import { DailyMetric } from '../metrics/entities/daily-metric.entity';
import {
  Dimension,
  DimensionMetric,
} from '../metrics/entities/dimension-metric.entity';
import { aggregateByKey, KeyTotals } from '../metrics/dimension.math';
import {
  addDays,
  aggregate,
  defaultEndDate,
  toIsoDate,
  MetricTotals,
  Period,
  periodEndingOn,
  previousPeriod,
} from '../metrics/metrics.math';
import { Property } from '../properties/entities/property.entity';
import { PropertiesService } from '../properties/properties.service';
import { WorkspacesService } from '../workspaces/workspaces.service';
import {
  OpportunityEvent,
  OpportunityEventType,
} from './entities/opportunity-event.entity';
import { OpportunityMerge } from './entities/opportunity-merge.entity';
import { OpportunityObservation } from './entities/opportunity-observation.entity';
import { OpportunityRulesConfig } from './entities/opportunity-rules.entity';
import {
  Opportunity,
  OPPORTUNITY_PRIORITIES,
  OPPORTUNITY_STATUSES,
  OpportunityPriority,
  OpportunityStatus,
} from './entities/opportunity.entity';
import { parseCoverage, unreliableDimensions } from '../sync/coverage';
import { mergeRules, RuleConfig } from './rules.config';
import { IndexingService } from '../indexing/indexing.service';
import { evaluateIndexing } from './indexing.rules';
import { DoneNotificationService } from './done-notification.service';
import { normalizeKey } from './identity';
import {
  episodeFor,
  LastObservation,
  observationValues,
  summarizeEpisodes,
} from './observations';
import { defaultRemeasureAt, readEvidence } from './remeasure';
import {
  evaluate,
  Finding,
  fingerprint,
  priorityFromScore,
  ScanInput,
} from './rules.engine';

export interface ListFilter {
  status?: string;
  property_id?: number;
  rule?: string;
  priority?: string;
  assignee_id?: number;
  subject?: string;
  /** MISS-0207: only items in monitoring whose re-measure day has come */
  remeasure_due?: boolean;
}

export interface UpdateInput {
  status?: OpportunityStatus;
  priority?: OpportunityPriority;
  assignee_id?: number | null;
  due_date?: string | null;
  /** MISS-0207: day of the scheduled re-measure; only while status = monitoring */
  remeasure_at?: string;
  note?: string;
}

const IMPACT_DAYS = 14;

/** One opportunity this scan created (MISS-0203): the post-scan assignment modal groups these. */
export interface ScanNewItem {
  id: number;
  property_id: number;
  rule: Opportunity['rule'];
  subject: Opportunity['subject'];
  key_text: string;
  priority: OpportunityPriority;
  title: string;
}

export interface ScanResult {
  /** ties the created opportunities to this run: the assignment endpoint only accepts these */
  scan_id: string;
  properties: number;
  /** properties whose evaluation threw; the others were still scanned */
  failed: number;
  created: number;
  /** existing findings seen again with fresh evidence (not reopened) */
  updated: number;
  /** done findings that came back after the regression window and were reopened */
  reopened: number;
  findings: number;
  skipped: number;
  new_items: ScanNewItem[];
}

/** A manual scan run in the background (MISS-0203): polled, so no proxy timeout cuts it. */
export interface ScanJob {
  scan_id: string;
  workspace_id: number;
  status: 'running' | 'done' | 'failed';
  started_at: string;
  finished_at: string | null;
  result: ScanResult | null;
  error: string | null;
}

/** finished jobs are kept this long for the poller, then dropped */
const SCAN_JOB_TTL_MS = 60 * 60 * 1000;

export interface ScanAssignmentGroup {
  assignee_id: number;
  ids: number[];
}

export interface ScanAssignmentResult {
  assigned: { id: number; assignee_id: number }[];
  /** already held by the requested member (a retry): nothing changed */
  unchanged: { id: number; assignee_id: number }[];
  /** someone else assigned it meanwhile: left as it is */
  conflicts: { id: number; assignee_id: number }[];
  /** not created by this scan, closed since, or gone */
  skipped: { id: number; reason: 'not_in_scan' | 'closed' | 'not_found' }[];
}

@Injectable()
export class OpportunitiesService {
  private readonly logger = new Logger(OpportunitiesService.name);
  private scanning = false;
  private readonly jobs = new Map<string, ScanJob>();

  constructor(
    @InjectRepository(Opportunity)
    private readonly repo: Repository<Opportunity>,
    @InjectRepository(OpportunityEvent)
    private readonly events: Repository<OpportunityEvent>,
    @InjectRepository(OpportunityObservation)
    private readonly observations: Repository<OpportunityObservation>,
    @InjectRepository(OpportunityMerge)
    private readonly merges: Repository<OpportunityMerge>,
    @InjectRepository(OpportunityRulesConfig)
    private readonly rulesRepo: Repository<OpportunityRulesConfig>,
    @InjectRepository(DailyMetric)
    private readonly daily: Repository<DailyMetric>,
    @InjectRepository(DimensionMetric)
    private readonly dims: Repository<DimensionMetric>,
    private readonly properties: PropertiesService,
    private readonly workspaces: WorkspacesService,
    private readonly gsc: GscService,
    private readonly indexing: IndexingService,
    private readonly doneNotifications: DoneNotificationService,
  ) {}

  // ---- rules -----------------------------------------------------------

  async getRules(): Promise<RuleConfig> {
    const ws = await this.workspaces.current();
    const row = await this.rulesRepo.findOne({
      where: { workspace_id: ws.id },
    });
    return mergeRules(row ? safeParse(row.config) : {});
  }

  async putRules(partial: unknown): Promise<RuleConfig> {
    const ws = await this.workspaces.current();
    const merged = mergeRules(partial);
    const row =
      (await this.rulesRepo.findOne({ where: { workspace_id: ws.id } })) ??
      this.rulesRepo.create({ workspace_id: ws.id, config: '{}' });
    row.config = JSON.stringify(merged);
    await this.rulesRepo.save(row);
    return merged;
  }

  // ---- scan ------------------------------------------------------------

  isScanning(): boolean {
    return this.scanning;
  }

  /**
   * Evaluate every connected property; returns counts. Safe to re-run: fingerprints dedupe.
   * MISS-0203: the opportunities created by this run are returned with a scan id, so the
   * post-scan modal can assign exactly those, never items an older or later scan found.
   */
  async scan(scanId: string = randomUUID()): Promise<ScanResult> {
    if (this.scanning) {
      throw new BadRequestException('A scan is already running');
    }
    this.scanning = true;
    const result: ScanResult = {
      scan_id: scanId,
      properties: 0,
      failed: 0,
      created: 0,
      updated: 0,
      reopened: 0,
      findings: 0,
      skipped: 0,
      new_items: [],
    };
    try {
      const ws = await this.workspaces.current();
      const cfg = await this.getRules();
      const props = (await this.properties.list()).filter(
        (p) => p.status === 'connected' && p.data_since,
      );
      for (const property of props) {
        try {
          const findings = await this.evaluateProperty(property, cfg);
          result.findings += findings.length;
          const r = await this.persist(
            ws.id,
            property,
            findings,
            cfg,
            result.scan_id,
          );
          result.created += r.created;
          result.updated += r.updated;
          result.reopened += r.reopened;
          result.skipped += r.skipped;
          result.new_items.push(...r.new_items);
          result.properties += 1;
        } catch (err) {
          result.failed += 1;
          this.logger.warn(
            `scan ${property.site_url}: ${(err as Error).message}`,
          );
        }
      }
    } finally {
      this.scanning = false;
    }
    this.logger.log(
      `scan ${result.scan_id}: ${result.properties} properties (${result.failed} failed), ${result.findings} findings, ${result.created} new, ${result.updated} refreshed, ${result.reopened} reopened`,
    );
    return result;
  }

  /**
   * MISS-0203: start a manual scan in the background and return its id at once. A scan of
   * a 20-property workspace takes 25-60 s, longer than the web proxy waits for one request.
   */
  async startScan(): Promise<ScanJob> {
    const ws = await this.workspaces.current();
    if (this.scanning) {
      throw new BadRequestException('A scan is already running');
    }
    const now = Date.now();
    for (const [id, j] of this.jobs) {
      if (j.finished_at && now - Date.parse(j.finished_at) > SCAN_JOB_TTL_MS)
        this.jobs.delete(id);
    }
    const job: ScanJob = {
      scan_id: randomUUID(),
      workspace_id: ws.id,
      status: 'running',
      started_at: new Date(now).toISOString(),
      finished_at: null,
      result: null,
      error: null,
    };
    this.jobs.set(job.scan_id, job);
    // scan() flips `scanning` synchronously, before its first await: no second start slips in
    void this.workspaces
      .runAs(ws.id, () => this.scan(job.scan_id))
      .then((result) => {
        job.status = 'done';
        job.result = result;
      })
      .catch((err: Error) => {
        job.status = 'failed';
        job.error = err.message;
        this.logger.warn(`scan ${job.scan_id} failed: ${err.message}`);
      })
      .finally(() => {
        job.finished_at = new Date().toISOString();
      });
    return this.presentJob(job);
  }

  /** Poll one background scan of the caller's workspace; another workspace's id is a 404. */
  async scanJob(scanId: string): Promise<ScanJob> {
    const ws = await this.workspaces.current();
    const job = this.jobs.get(scanId);
    if (!job || job.workspace_id !== ws.id)
      throw new NotFoundException(
        'Scan not found (finished more than an hour ago, or the server restarted)',
      );
    return this.presentJob(job);
  }

  private presentJob(job: ScanJob): ScanJob {
    return { ...job };
  }

  /**
   * MISS-0203: assign the opportunities one scan created, group by group. Only items whose
   * "created" event carries this scan id are touched; an item someone assigned meanwhile is
   * reported as a conflict and kept (conditional update, never an overwrite). Re-sending the
   * same request is safe: items already held by the requested member come back unchanged.
   */
  async assignScanResults(
    scanId: string,
    userId: number,
    groups: ScanAssignmentGroup[],
  ): Promise<ScanAssignmentResult> {
    const ws = await this.workspaces.current();
    const target = new Map<number, number>();
    for (const g of groups) {
      for (const id of g.ids) {
        if (target.has(id) && target.get(id) !== g.assignee_id)
          throw new BadRequestException(
            `Opportunity ${id} is in more than one group`,
          );
        target.set(id, g.assignee_id);
      }
    }
    for (const assignee of new Set(groups.map((g) => g.assignee_id))) {
      if (!(await this.workspaces.isMember(ws.id, assignee)))
        throw new BadRequestException(
          'Assignee must be a member of this workspace',
        );
    }
    const out: ScanAssignmentResult = {
      assigned: [],
      unchanged: [],
      conflicts: [],
      skipped: [],
    };
    const ids = [...target.keys()];
    if (!ids.length) return out;

    const inScan = new Set(
      (
        await this.events
          .createQueryBuilder('e')
          .select('e.opportunity_id', 'id')
          .innerJoin('e.opportunity', 'o')
          .where('o.workspace_id = :ws', { ws: ws.id })
          .andWhere('e.opportunity_id IN (:...ids)', { ids })
          .andWhere("e.type = 'created'")
          .andWhere(
            "JSON_UNQUOTE(JSON_EXTRACT(e.payload, '$.scan_id')) = :sid",
            {
              sid: scanId,
            },
          )
          .getRawMany<{ id: number | string }>()
      ).map((r) => Number(r.id)),
    );

    for (const [id, assignee] of target) {
      if (!inScan.has(id)) {
        out.skipped.push({ id, reason: 'not_in_scan' });
        continue;
      }
      // compare-and-set: only an unassigned, still active item takes the assignee
      const res = await this.repo
        .createQueryBuilder()
        .update(Opportunity)
        .set({ assignee_id: assignee })
        .where('id = :id AND workspace_id = :ws', { id, ws: ws.id })
        .andWhere('assignee_id IS NULL')
        .andWhere("status IN ('open','in_progress')")
        .execute();
      if (res.affected) {
        await this.log(id, userId, 'assignee', {
          from: null,
          to: assignee,
          scan_id: scanId,
        });
        out.assigned.push({ id, assignee_id: assignee });
        continue;
      }
      const now = await this.repo.findOne({
        where: { id, workspace_id: ws.id },
      });
      if (!now) out.skipped.push({ id, reason: 'not_found' });
      else if (now.assignee_id === assignee)
        out.unchanged.push({ id, assignee_id: assignee });
      else if (now.assignee_id !== null)
        out.conflicts.push({ id, assignee_id: now.assignee_id });
      else out.skipped.push({ id, reason: 'closed' });
    }
    this.logger.log(
      `scan ${scanId} assignment: ${out.assigned.length} assigned, ${out.unchanged.length} unchanged, ${out.conflicts.length} conflicts, ${out.skipped.length} skipped`,
    );
    return out;
  }

  private async evaluateProperty(
    property: Property,
    cfg: RuleConfig,
  ): Promise<Finding[]> {
    const end = defaultEndDate();
    const period = periodEndingOn(end, cfg.window_days);
    const previous = previousPeriod(period);
    const dailyRows = await this.daily.find({
      where: { property_id: property.id },
    });
    const inRange = (d: string, p: Period) => d >= p.start && d <= p.end;
    // a dimension whose stored rows are incomplete (page cap / failed fetch since the last
    // complete backfill) would produce false drops: its rules are skipped for this run
    const unreliable = unreliableDimensions(parseCoverage(property.coverage));
    if (unreliable.length) {
      this.logger.warn(
        `scan ${property.site_url}: skipping ${unreliable.join(', ')} rules, stored rows are incomplete (see property coverage)`,
      );
    }
    const empty = { current: [] as KeyTotals[], previous: [] as KeyTotals[] };
    const input: ScanInput = {
      period,
      previous,
      property: {
        current: aggregate(dailyRows.filter((r) => inRange(r.date, period))),
        previous: aggregate(dailyRows.filter((r) => inRange(r.date, previous))),
      },
      pages: unreliable.includes('page')
        ? empty
        : {
            current: await this.keyTotals(property.id, 'page', period),
            previous: await this.keyTotals(property.id, 'page', previous),
          },
      queries: unreliable.includes('query')
        ? empty
        : {
            current: await this.keyTotals(property.id, 'query', period),
            previous: await this.keyTotals(property.id, 'query', previous),
          },
      queryPages: [],
    };
    if (cfg.cannibalization.enabled) {
      try {
        const res = await this.gsc.queryAll(
          property.site_url,
          period.start,
          period.end,
          ['query', 'page'],
        );
        input.queryPages = res.rows.map((r) => ({
          query: r.keys[0],
          page: r.keys[1],
          clicks: r.clicks,
          impressions: r.impressions,
          position: r.position,
        }));
      } catch (err) {
        this.logger.warn(
          `query×page pull failed for ${property.site_url}: ${(err as Error).message}`,
        );
      }
    }
    const findings = evaluate(input, cfg);
    // Page indexing rules (MITP-0833): report imports + URL Inspection, independent of the
    // Search Analytics coverage above
    try {
      const idx = await this.indexing.scanInput(property.id);
      findings.push(
        ...evaluateIndexing({ site_url: property.site_url, ...idx }, cfg),
      );
    } catch (err) {
      this.logger.warn(
        `indexing rules ${property.site_url}: ${(err as Error).message}`,
      );
    }
    return findings;
  }

  /** Scan one property now (after an indexing import or refresh). Same dedupe as scan(). */
  async scanProperty(propertyId: number): Promise<{
    findings: number;
    created: number;
    updated: number;
    reopened: number;
    skipped: number;
  }> {
    const ws = await this.workspaces.current();
    const property = await this.properties.get(propertyId);
    const cfg = await this.getRules();
    const findings = await this.evaluateProperty(property, cfg);
    const r = await this.persist(ws.id, property, findings, cfg, null);
    return {
      findings: findings.length,
      created: r.created,
      updated: r.updated,
      reopened: r.reopened,
      skipped: r.skipped,
    };
  }

  private async keyTotals(
    propertyId: number,
    dimension: Dimension,
    period: Period,
  ): Promise<KeyTotals[]> {
    const rows = await this.dims
      .createQueryBuilder('m')
      .select([
        'm.key_text AS key_text',
        'm.clicks AS clicks',
        'm.impressions AS impressions',
        'm.position AS position',
      ])
      .where('m.property_id = :propertyId', { propertyId })
      .andWhere('m.dimension = :dimension', { dimension })
      .andWhere('m.date BETWEEN :start AND :end', period)
      .getRawMany<{
        key_text: string;
        clicks: number;
        impressions: number;
        position: number;
      }>();
    return aggregateByKey(
      rows.map((r) => ({
        key_text: r.key_text,
        clicks: Number(r.clicks),
        impressions: Number(r.impressions),
        position: Number(r.position),
      })),
    );
  }

  /**
   * Upsert the findings of one property (MITP-2015). One opportunity per identity
   * (fingerprint); every detection writes the day's observation, whatever the status, and
   * never touches assignee, status, priority, due date or notes. A finding that returns
   * after a gap, or reopens a completed item, starts a new episode on the same opportunity.
   */
  private async persist(
    workspaceId: number,
    property: Property,
    findings: Finding[],
    cfg: RuleConfig,
    scanId: string | null,
  ) {
    const now = new Date();
    const today = toIsoDate(now);
    const counts = {
      created: 0,
      updated: 0,
      reopened: 0,
      skipped: 0,
      new_items: [] as ScanNewItem[],
    };
    const fps = findings.map((f) => fingerprint(property.id, f));
    const existing = fps.length
      ? await this.repo.find({
          where: { workspace_id: workspaceId, fingerprint: In(fps) },
        })
      : [];
    const byFp = new Map(existing.map((o) => [o.fingerprint, o]));
    const lastSeen = await this.lastObservations(existing.map((o) => o.id));

    for (let i = 0; i < findings.length; i += 1) {
      const f = findings[i];
      const fp = fps[i];
      let current = byFp.get(fp);
      let reopened = false;
      if (!current) {
        const made = await this.createOnce(workspaceId, property, f, fp, now);
        if (made.created) {
          const opp = made.opportunity;
          byFp.set(fp, opp);
          await this.log(opp.id, null, 'created', {
            score: f.score,
            title: f.title,
            ...(scanId ? { scan_id: scanId } : {}),
          });
          await this.observe(opp.id, f, scanId, today, 1);
          lastSeen.set(opp.id, { observed_on: today, episode: 1 });
          counts.created += 1;
          counts.new_items.push({
            id: opp.id,
            property_id: opp.property_id,
            rule: opp.rule,
            subject: opp.subject,
            key_text: opp.key_text,
            priority: opp.priority,
            title: opp.title,
          });
          continue;
        }
        // a concurrent run created it first: carry on as an update of that row
        current = made.opportunity;
        byFp.set(fp, current);
        for (const [id, last] of await this.lastObservations([current.id]))
          lastSeen.set(id, last);
      }
      if (current.status === 'done') {
        const since = current.completed_at
          ? (now.getTime() - current.completed_at.getTime()) / 86_400_000
          : Infinity;
        if (since >= cfg.regression_days) {
          // regression: reopen with fresh evidence, history kept
          current.status = 'open';
          current.completed_at = null;
          await this.log(current.id, null, 'status', {
            from: 'done',
            to: 'open',
            reason: `finding returned ${Math.round(since)} days after completion`,
          });
          reopened = true;
        }
      }
      const ep = episodeFor(
        lastSeen.get(current.id) ?? null,
        today,
        cfg.episode_gap_days,
        reopened,
      );
      await this.observe(current.id, f, scanId, today, ep.episode);
      lastSeen.set(current.id, { observed_on: today, episode: ep.episode });
      if (ep.started) {
        await this.log(current.id, null, 'episode_started', {
          episode: ep.episode,
          gap_days: ep.gap_days,
          reopened,
        });
      }
      // MISS-0207: an item waiting for its re-measure is neither reopened nor re-alerted
      if (current.status === 'dismissed' || current.status === 'monitoring') {
        current.last_seen_at = now;
        await this.repo.save(current);
        counts.skipped += 1;
        continue;
      }
      if (current.status === 'done') {
        // completed less than regression_days ago: observed, card left as it is
        counts.skipped += 1;
        continue;
      }
      current.last_seen_at = now;
      current.score = f.score;
      current.confidence = f.confidence;
      current.title = f.title.slice(0, 255);
      current.reason = f.reason;
      current.suggested_action = f.suggested_action;
      current.evidence = JSON.stringify(f.evidence);
      await this.repo.save(current);
      // MISS-0203: reopened items are reported apart, never mixed with the new ones
      if (reopened) counts.reopened += 1;
      else counts.updated += 1;
    }
    return counts;
  }

  /**
   * Insert a new opportunity. The unique fingerprint is the guard against duplicates: when
   * another run inserted the same identity in between, that row is returned instead.
   */
  private async createOnce(
    workspaceId: number,
    property: Property,
    f: Finding,
    fp: string,
    now: Date,
  ): Promise<{ opportunity: Opportunity; created: boolean }> {
    try {
      const opportunity = await this.repo.save(
        this.repo.create({
          workspace_id: workspaceId,
          property_id: property.id,
          rule: f.rule,
          subject: f.subject,
          key_text: normalizeKey(f.subject, f.key_text).slice(0, 2048),
          fingerprint: fp,
          status: 'open',
          priority: priorityFromScore(f.score),
          score: f.score,
          confidence: f.confidence,
          title: f.title.slice(0, 255),
          reason: f.reason,
          suggested_action: f.suggested_action,
          evidence: JSON.stringify(f.evidence),
          first_seen_at: now,
          last_seen_at: now,
        }),
      );
      return { opportunity, created: true };
    } catch (err) {
      if (!isDuplicateKey(err)) throw err;
      const opportunity = await this.repo.findOne({
        where: { workspace_id: workspaceId, fingerprint: fp },
      });
      if (!opportunity) throw err;
      return { opportunity, created: false };
    }
  }

  /** Latest observation (day + episode) of each opportunity. */
  private async lastObservations(
    ids: number[],
  ): Promise<Map<number, LastObservation>> {
    const out = new Map<number, LastObservation>();
    if (!ids.length) return out;
    const rows = await this.observations
      .createQueryBuilder('ob')
      .select('ob.opportunity_id', 'opportunity_id')
      .addSelect("DATE_FORMAT(MAX(ob.observed_on), '%Y-%m-%d')", 'observed_on')
      .addSelect('MAX(ob.episode)', 'episode')
      .where('ob.opportunity_id IN (:...ids)', { ids })
      .groupBy('ob.opportunity_id')
      .getRawMany<{
        opportunity_id: number;
        observed_on: string;
        episode: string;
      }>();
    for (const r of rows)
      out.set(Number(r.opportunity_id), {
        observed_on: r.observed_on,
        episode: Number(r.episode),
      });
    return out;
  }

  /** Write the day's observation: one row per opportunity per day, a re-run updates it. */
  private async observe(
    opportunityId: number,
    f: Finding,
    scanId: string | null,
    today: string,
    episode: number,
  ): Promise<void> {
    // updateEntity(false): a re-run with identical values changes no row, MySQL then
    // returns no insert id and TypeORM's entity reload would throw
    await this.observations
      .createQueryBuilder()
      .insert()
      .values({
        opportunity_id: opportunityId,
        observed_on: today,
        scan_id: scanId,
        episode,
        ...observationValues(f),
      })
      .orUpdate(
        [
          'scan_id',
          'episode',
          'period_start',
          'period_end',
          'score',
          'confidence',
          'title',
          'metrics',
        ],
        ['opportunity_id', 'observed_on'],
      )
      .updateEntity(false)
      .execute();
  }

  // ---- read ------------------------------------------------------------

  /**
   * Without `paging` every matching row is returned (reports, API consumers). With it, one
   * page (MISS-0197); the page is clamped so a list that shrank never comes back blank.
   */
  async list(filter: ListFilter, paging?: { page: number; page_size: number }) {
    const ws = await this.workspaces.current();
    const qb = this.repo
      .createQueryBuilder('o')
      .where('o.workspace_id = :ws', { ws: ws.id });
    if (filter.status && filter.status !== 'all') {
      if (filter.status === 'active')
        qb.andWhere("o.status IN ('open','in_progress')");
      else qb.andWhere('o.status = :status', { status: filter.status });
    }
    if (filter.property_id)
      qb.andWhere('o.property_id = :pid', { pid: filter.property_id });
    if (filter.rule) qb.andWhere('o.rule = :rule', { rule: filter.rule });
    if (filter.priority)
      qb.andWhere('o.priority = :priority', { priority: filter.priority });
    if (filter.subject)
      qb.andWhere('o.subject = :subject', { subject: filter.subject });
    if (filter.assignee_id)
      qb.andWhere('o.assignee_id = :aid', { aid: filter.assignee_id });
    const today = toIsoDate(new Date());
    if (filter.remeasure_due)
      qb.andWhere("o.status = 'monitoring'").andWhere(
        'o.remeasure_at <= :today',
        { today },
      );
    qb.orderBy(
      "FIELD(o.status,'open','in_progress','monitoring','done','dismissed')",
      'ASC',
    )
      .addOrderBy('o.score', 'DESC')
      .addOrderBy('o.last_seen_at', 'DESC')
      .addOrderBy('o.id', 'DESC'); // stable order across pages
    let items: Opportunity[];
    let total: number;
    let page = 1;
    if (paging) {
      total = await qb.getCount();
      const last = Math.max(1, Math.ceil(total / paging.page_size));
      page = Math.min(
        Math.max(1, Number.isFinite(paging.page) ? Math.floor(paging.page) : 1),
        last,
      );
      items = await qb
        .skip((page - 1) * paging.page_size)
        .take(paging.page_size)
        .getMany();
    } else {
      items = await qb.getMany();
      total = items.length;
    }
    const counts = await this.repo
      .createQueryBuilder('o')
      .select('o.status', 'status')
      .addSelect('COUNT(*)', 'n')
      .where('o.workspace_id = :ws', { ws: ws.id })
      .groupBy('o.status')
      .getRawMany<{ status: OpportunityStatus; n: string }>();
    const remeasureDue = await this.repo
      .createQueryBuilder('o')
      .where('o.workspace_id = :ws', { ws: ws.id })
      .andWhere("o.status = 'monitoring'")
      .andWhere('o.remeasure_at <= :today', { today })
      .getCount();
    const seen = new Map<number, number>();
    if (items.length) {
      const rows = await this.observations
        .createQueryBuilder('ob')
        .select('ob.opportunity_id', 'opportunity_id')
        .addSelect('COUNT(*)', 'n')
        .where('ob.opportunity_id IN (:...ids)', {
          ids: items.map((o) => o.id),
        })
        .groupBy('ob.opportunity_id')
        .getRawMany<{ opportunity_id: number; n: string }>();
      for (const r of rows) seen.set(Number(r.opportunity_id), Number(r.n));
    }
    return {
      items: items.map((o) => ({
        ...this.present(o),
        // MITP-2015: days on which a scan detected it
        observations_count: seen.get(o.id) ?? 0,
      })),
      counts: Object.fromEntries(
        OPPORTUNITY_STATUSES.map((s) => [
          s,
          Number(counts.find((c) => c.status === s)?.n ?? 0),
        ]),
      ),
      // MISS-0207: monitoring items whose re-measure day has come (the "Due" badge)
      remeasure_due: remeasureDue,
      scanning: this.scanning,
      total,
      page,
      page_size: paging?.page_size ?? null,
    };
  }

  /**
   * MITP-2015: `id` may be a duplicate that was merged; the canonical record is returned
   * and `requested_id` tells the caller which address was asked for.
   */
  async get(id: number) {
    const opp = await this.find(id);
    const events = await this.events.find({
      where: { opportunity_id: opp.id },
      order: { created_at: 'ASC', id: 'ASC' },
    });
    const observations = await this.observations.find({
      where: { opportunity_id: opp.id },
      order: { observed_on: 'ASC', id: 'ASC' },
    });
    const merged = await this.merges.find({
      where: { canonical_id: opp.id },
      order: { old_id: 'ASC' },
    });
    return {
      ...this.present(opp),
      requested_id: id,
      events: events.map((e) => ({
        ...e,
        payload: e.payload ? safeParse(e.payload) : null,
      })),
      // chronological; the last one is the latest scan that detected it
      observations: observations.map((ob) => ({
        id: ob.id,
        scan_id: ob.scan_id,
        observed_on: ob.observed_on,
        period_start: ob.period_start,
        period_end: ob.period_end,
        score: ob.score,
        confidence: ob.confidence,
        title: ob.title,
        episode: ob.episode,
        metrics: ob.metrics ? safeParse(ob.metrics) : null,
      })),
      episodes: summarizeEpisodes(observations),
      merged_from: merged.map((m) => ({
        old_id: m.old_id,
        old_key_text: m.old_key_text,
        old_status: m.old_status,
        merged_at: m.merged_at,
      })),
      impact: await this.impact(opp),
    };
  }

  /** Before/after around completion: the subject's metrics IMPACT_DAYS before vs after completed_at. */
  private async impact(opp: Opportunity) {
    if (!opp.completed_at) return null;
    const done = opp.completed_at.toISOString().slice(0, 10);
    const before: Period = {
      start: addDays(done, -IMPACT_DAYS),
      end: addDays(done, -1),
    };
    const after: Period = {
      start: addDays(done, 1),
      end: addDays(done, IMPACT_DAYS),
    };
    const through = defaultEndDate();
    const afterAvailable: Period = {
      start: after.start,
      end: after.end < through ? after.end : through,
    };
    const daysAvailable =
      afterAvailable.end >= afterAvailable.start ? daysIn(afterAvailable) : 0;

    const totals = async (p: Period): Promise<MetricTotals> => {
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
    };
    return {
      completed_on: done,
      window_days: IMPACT_DAYS,
      before: { period: before, totals: await totals(before) },
      after: {
        period: afterAvailable,
        days_available: daysAvailable,
        totals: daysAvailable ? await totals(afterAvailable) : null,
      },
      note:
        daysAvailable < IMPACT_DAYS
          ? `Only ${daysAvailable} of ${IMPACT_DAYS} days after completion have data yet (GSC lags ~3 days).`
          : null,
    };
  }

  // ---- write -----------------------------------------------------------

  async update(id: number, userId: number, input: UpdateInput) {
    const opp = await this.find(id);
    id = opp.id; // MITP-2015: a merged id resolves to its canonical record
    let becameDone = false;
    const wasMonitoring = opp.status === 'monitoring';
    if (input.status !== undefined && input.status !== opp.status) {
      if (!OPPORTUNITY_STATUSES.includes(input.status))
        throw new BadRequestException('Invalid status');
      await this.log(id, userId, 'status', {
        from: opp.status,
        to: input.status,
      });
      becameDone = input.status === 'done';
      opp.status = input.status;
      opp.completed_at =
        input.status === 'done'
          ? new Date()
          : input.status === 'open' ||
              input.status === 'in_progress' ||
              input.status === 'monitoring'
            ? null
            : opp.completed_at;
      opp.dismissed_at = input.status === 'dismissed' ? new Date() : null;
    }
    if (input.priority !== undefined && input.priority !== opp.priority) {
      if (!OPPORTUNITY_PRIORITIES.includes(input.priority))
        throw new BadRequestException('Invalid priority');
      await this.log(id, userId, 'priority', {
        from: opp.priority,
        to: input.priority,
      });
      opp.priority = input.priority;
    }
    if (
      input.assignee_id !== undefined &&
      input.assignee_id !== opp.assignee_id
    ) {
      if (
        input.assignee_id !== null &&
        !(await this.workspaces.isMember(opp.workspace_id, input.assignee_id))
      ) {
        throw new BadRequestException(
          'Assignee must be a member of this workspace',
        );
      }
      await this.log(id, userId, 'assignee', {
        from: opp.assignee_id,
        to: input.assignee_id,
      });
      opp.assignee_id = input.assignee_id;
    }
    if (input.due_date !== undefined && input.due_date !== opp.due_date) {
      if (input.due_date && !/^\d{4}-\d{2}-\d{2}$/.test(input.due_date))
        throw new BadRequestException('due_date must be YYYY-MM-DD');
      await this.log(id, userId, 'due_date', {
        from: opp.due_date,
        to: input.due_date,
      });
      opp.due_date = input.due_date;
    }
    // MISS-0207: the re-measure day lives and dies with the "monitoring" status
    if (opp.status === 'monitoring') {
      if (input.remeasure_at !== undefined && !isIsoDate(input.remeasure_at))
        throw new BadRequestException('remeasure_at must be YYYY-MM-DD');
      const next =
        input.remeasure_at ??
        opp.remeasure_at ??
        defaultRemeasureAt(
          toIsoDate(new Date()),
          readEvidence(safeParse(opp.evidence)).windowDays,
        );
      if (next !== opp.remeasure_at || !wasMonitoring) {
        await this.log(id, userId, 'remeasure_scheduled', {
          from: wasMonitoring ? opp.remeasure_at : null,
          to: next,
          default: input.remeasure_at === undefined,
        });
        opp.remeasure_at = next;
      }
    } else {
      if (input.remeasure_at !== undefined)
        throw new BadRequestException(
          'Set the status to "monitoring" to plan a re-measure',
        );
      // the stored result stays as history; only the plan is dropped
      if (wasMonitoring) opp.remeasure_at = null;
    }
    if (input.note && input.note.trim()) {
      await this.log(id, userId, 'note', {
        text: input.note.trim().slice(0, 4000),
      });
    }
    await this.repo.save(opp);
    // MISS-0198: tell the whole workspace, only on the transition into "done"
    if (becameDone) {
      const full = await this.repo.findOne({
        where: { id, workspace_id: opp.workspace_id },
        relations: { property: true },
      });
      this.doneNotifications.dispatch(full ?? opp, userId, input.note);
    }
    return this.get(id);
  }

  /** MISS-0190: history line "AI prompt copied"; the prompt itself is built in the browser. */
  async promptCopied(
    id: number,
    userId: number,
    input: { variant: string; lang: string },
  ): Promise<void> {
    id = (await this.find(id)).id; // MITP-2015: merged id → canonical
    await this.log(id, userId, 'ai_prompt_copied', {
      variant: input.variant,
      lang: input.lang,
    });
  }

  private async find(id: number): Promise<Opportunity> {
    const ws = await this.workspaces.current();
    const opp = await this.repo.findOne({ where: { id, workspace_id: ws.id } });
    if (opp) return opp;
    // MITP-2015: an id absorbed by a merge keeps resolving to its canonical record
    const merge = await this.merges.findOne({
      where: { old_id: id, workspace_id: ws.id },
    });
    const canonical = merge
      ? await this.repo.findOne({
          where: { id: merge.canonical_id, workspace_id: ws.id },
        })
      : null;
    if (!canonical) throw new NotFoundException('Opportunity not found');
    return canonical;
  }

  private async log(
    opportunityId: number,
    userId: number | null,
    type: OpportunityEventType,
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

  private present(o: Opportunity) {
    return {
      ...o,
      evidence: safeParse(o.evidence),
      remeasure_result: o.remeasure_result
        ? safeParse(o.remeasure_result)
        : null,
    };
  }
}

/** MySQL duplicate-key error (the unique fingerprint or the one-observation-per-day guard). */
function isDuplicateKey(err: unknown): boolean {
  if (!(err instanceof QueryFailedError)) return false;
  const driver = err.driverError as { code?: string; errno?: number };
  return driver?.code === 'ER_DUP_ENTRY' || driver?.errno === 1062;
}

function safeParse(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function isIsoDate(v: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime())
  );
}

function daysIn(p: Period): number {
  const a = new Date(`${p.start}T00:00:00Z`).getTime();
  const b = new Date(`${p.end}T00:00:00Z`).getTime();
  return Math.round((b - a) / 86_400_000) + 1;
}
