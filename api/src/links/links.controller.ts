import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  ConflictException,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PropertiesService } from '../properties/properties.service';
import { Property } from '../properties/entities/property.entity';
import { OverviewService, resolvePeriod } from '../overview/overview.service';
import type { KeyFilters } from '../overview/overview.service';
import { TrackedUrl } from '../indexing/entities/tracked-url.entity';
import { DimensionMetric } from '../metrics/entities/dimension-metric.entity';
import { LinkMap } from './link-map.entity';
import type { Funnel, Visit } from './link-map.entity';
import { crawl, scope } from './crawl';

// The crawler stops at 1,000 pages, so a larger seed list cannot add coverage
// and would only inflate every response and the funnel pickers.
export const INVENTORY_LIMIT = 2000;
// Crawls run inside the API process: bound the parallel load and re-runs.
export const MAX_CRAWLS = 2;
export const CRAWL_COOLDOWN_MS = 5 * 60_000;

export class CrawlError extends Error {}
/** Explain a crawl with no usable page in words the site owner can act on. */
export function emptyCrawlReason(statuses: number[]) {
  const blocked = statuses.filter((s) => [401, 403, 429, 503].includes(s));
  if (statuses.length && blocked.length >= statuses.length / 2)
    return `The site refused the crawler (HTTP ${blocked[0]}). Allow the user agent Spider-LinkMap/1.0 in the site's firewall or CDN bot rules, then crawl again.`;
  return 'No page returned readable HTML. Check that the site is online and serves HTML, then crawl again.';
}

function key(p: Property) {
  return { property_id: p.id, workspace_id: p.workspace_id };
}
function check(ok: unknown) {
  if (!ok)
    throw new BadRequestException(
      'Invalid property, URL, funnel or session data',
    );
}
function label(value: string) {
  return typeof value === 'string' && /^[\w .:-]{1,80}$/.test(value);
}
export function validateVisits(site: string, visits: Visit[]) {
  const { internal } = scope(site);
  check(Array.isArray(visits) && visits.length <= 2000);
  return visits.map((v) => {
    check(
      typeof v?.date === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(v.date) &&
        Array.isArray(v.events) &&
        v.events.length &&
        v.events.length <= 500,
    );
    resolvePeriod({ start: v.date, end: v.date });
    return {
      date: v.date,
      events: v.events.map((e) => {
        const url =
          typeof e?.url === 'string' && e.url.trim() && internal(e.url);
        check(url && label(e.event));
        return { url, event: e.event };
      }),
    };
  });
}

@Controller('properties/:id/links')
export class LinksController {
  private readonly log = new Logger(LinksController.name);
  private jobs = new Map<
    string,
    { count: number; running: boolean; error?: string; finished?: number }
  >();
  constructor(
    private properties: PropertiesService,
    private overview: OverviewService,
    @InjectRepository(LinkMap) private maps: Repository<LinkMap>,
    @InjectRepository(TrackedUrl) private urls: Repository<TrackedUrl>,
    @InjectRepository(DimensionMetric)
    private dims: Repository<DimensionMetric>,
  ) {}
  private async inventory(id: number) {
    const [tracked, gsc] = await Promise.all([
      this.urls.find({
        select: { url: true },
        where: { property_id: id, in_sitemap: true },
        take: INVENTORY_LIMIT,
      }),
      // Pages with the most search clicks first, so the cap keeps the landings that matter.
      this.dims
        .createQueryBuilder('m')
        .select('m.key_text', 'url')
        .where('m.property_id = :id AND m.dimension = :dimension', {
          id,
          dimension: 'page',
        })
        .groupBy('m.key_text')
        .orderBy('SUM(m.clicks)', 'DESC')
        .addOrderBy('SUM(m.impressions)', 'DESC')
        .limit(INVENTORY_LIMIT)
        .getRawMany<{ url: string }>(),
    ]);
    return [...new Set([...gsc, ...tracked].map((v) => v.url))].slice(
      0,
      INVENTORY_LIMIT,
    );
  }
  @Get()
  async graph(
    @Param('id', ParseIntPipe) id: number,
    @Query() q: KeyFilters & { start: string; end: string },
  ) {
    const p = await this.properties.get(id);
    const period = resolvePeriod({ start: q.start, end: q.end });
    const [data, metrics, inventory] = await Promise.all([
      this.maps.findOneBy(key(p)),
      this.overview.linkMetrics(id, period, q),
      this.inventory(id),
    ]);
    return {
      home: scope(p.site_url).home,
      inventory,
      metrics,
      snapshot: data?.snapshot ?? null,
      funnels: data?.funnels ?? [],
      visits: (data?.visits ?? []).filter(
        (v) => v.date >= period.start && v.date <= period.end,
      ),
      job: this.jobs.get(JSON.stringify(key(p))),
    };
  }
  @Get('progress')
  async progress(@Param('id', ParseIntPipe) id: number) {
    const p = await this.properties.get(id);
    return (
      this.jobs.get(JSON.stringify(key(p))) ?? { running: false, count: 0 }
    );
  }
  @Post('crawl')
  async start(@Param('id', ParseIntPipe) id: number) {
    const p = await this.properties.get(id);
    if (p.status !== 'connected')
      throw new ConflictException('Connect the property first');
    const k = JSON.stringify(key(p));
    const last = this.jobs.get(k);
    if (last?.running) return last;
    if (last?.finished && Date.now() - last.finished < CRAWL_COOLDOWN_MS)
      throw new HttpException(
        'This site was crawled a few minutes ago. Retry later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    if ([...this.jobs.values()].filter((j) => j.running).length >= MAX_CRAWLS)
      throw new HttpException(
        'Other crawls are running. Retry in a few minutes.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    const job: {
      count: number;
      running: boolean;
      error: string;
      finished?: number;
    } = { count: 0, running: true, error: '' };
    this.jobs.set(k, job);
    void this.inventory(id)
      .then((seeds) => crawl(p.site_url, seeds, (n) => (job.count = n)))
      .then(async (snapshot) => {
        if (!snapshot.pages.some((page) => page.status === 200 && !page.error))
          throw new CrawlError(
            emptyCrawlReason(snapshot.pages.map((page) => page.status)),
          );
        await this.maps.upsert({ ...key(p), snapshot }, [
          'property_id',
          'workspace_id',
        ]);
      })
      .catch((err: unknown) => {
        this.log.warn(
          `Crawl failed for property ${p.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
        job.error =
          err instanceof CrawlError
            ? err.message
            : 'Crawl failed. Check site access and retry.';
      })
      .finally(() => {
        job.running = false;
        job.finished = Date.now();
      });
    return job;
  }
  @Post('funnels')
  async save(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { funnels: Funnel[] },
  ) {
    const p = await this.properties.get(id);
    const { internal } = scope(p.site_url);
    check(Array.isArray(body?.funnels) && body.funnels.length <= 20);
    const funnels = body.funnels.map((f) => {
      check(
        typeof f?.name === 'string' &&
          f.name.trim() &&
          f.name.length <= 80 &&
          label(f.event) &&
          Array.isArray(f.entries) &&
          f.entries.length &&
          f.entries.length <= 20 &&
          Array.isArray(f.steps) &&
          f.steps.length <= 10,
      );
      check(
        [...f.entries, ...f.steps, f.goal].every(
          (url) => typeof url === 'string' && internal(url) === url,
        ),
      );
      return {
        name: f.name.trim(),
        entries: f.entries,
        steps: f.steps,
        goal: f.goal,
        event: f.event,
      };
    });
    check(new Set(funnels.map((f) => f.name)).size === funnels.length);
    await this.maps.upsert({ ...key(p), funnels }, [
      'property_id',
      'workspace_id',
    ]);
    return funnels;
  }
  @Post('sessions')
  async importSessions(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { site: string; visits: Visit[] },
  ) {
    const p = await this.properties.get(id);
    check(body?.site === p.site_url);
    const visits = validateVisits(p.site_url, body.visits);
    await this.maps.upsert({ ...key(p), visits }, [
      'property_id',
      'workspace_id',
    ]);
    return { count: visits.length };
  }
}
