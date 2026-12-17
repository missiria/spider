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
  private jobs = new Map<
    string,
    { count: number; running: boolean; error?: string }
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
      }),
      this.dims
        .createQueryBuilder('m')
        .select('DISTINCT m.key_text', 'url')
        .where('m.property_id = :id AND m.dimension = :dimension', {
          id,
          dimension: 'page',
        })
        .getRawMany<{ url: string }>(),
    ]);
    return [...new Set([...tracked, ...gsc].map((v) => v.url))];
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
    if (this.jobs.get(k)?.running) return this.jobs.get(k);
    const job = { count: 0, running: true, error: '' };
    this.jobs.set(k, job);
    void this.inventory(id)
      .then((seeds) => crawl(p.site_url, seeds, (n) => (job.count = n)))
      .then(async (snapshot) => {
        if (!snapshot.pages.some((page) => page.status === 200 && !page.error))
          throw new Error('Empty crawl');
        await this.maps.upsert({ ...key(p), snapshot }, [
          'property_id',
          'workspace_id',
        ]);
      })
      .catch(() => {
        job.error = 'Crawl failed. Check site access and retry.';
      })
      .finally(() => {
        job.running = false;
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
        name: f.name,
        entries: f.entries,
        steps: f.steps,
        goal: f.goal,
        event: f.event,
      };
    });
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
