import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { GscService } from '../gsc/gsc.service';
import { scope } from '../links/crawl';
import { LinkMap } from '../links/link-map.entity';
import { aggregateByKey, KeyTotals } from '../metrics/dimension.math';
import { DimensionMetric } from '../metrics/entities/dimension-metric.entity';
import { daysBetween, Period, previousPeriod } from '../metrics/metrics.math';
import {
  KeyFilters,
  OverviewService,
  PeriodQuery,
  resolveFilters,
  resolvePeriod,
} from '../overview/overview.service';
import { Property } from '../properties/entities/property.entity';
import { parseCoverage, unreliableDimensions } from '../sync/coverage';
import {
  Comparison,
  comparisonOf,
  CONTENT_MODES,
  ContentMode,
  ContentRow,
  DEFAULT_THRESHOLDS,
  joinPeriods,
  joinQueries,
  queryCoverage,
  rank,
} from './content.math';

export const SUMMARY_ROWS = 5;
export const MAX_LIMIT = 500;
const QUERY_CACHE_TTL_MS = 60 * 60_000;
const QUERY_CACHE_MAX = 500;
const PARTIAL_QUERY_COVERAGE = 0.9;

export type ContentRequestMode = 'summary' | ContentMode;

export function parseMode(raw?: string): ContentRequestMode {
  if (!raw || raw === 'summary') return 'summary';
  if ((CONTENT_MODES as readonly string[]).includes(raw))
    return raw as ContentMode;
  throw new BadRequestException(
    `mode must be summary, ${CONTENT_MODES.join(', ')}`,
  );
}

export function parseLimit(raw?: string): number {
  if (raw === undefined || raw === '') return MAX_LIMIT;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT)
    throw new BadRequestException(
      `limit must be an integer between 1 and ${MAX_LIMIT}`,
    );
  return n;
}

/** URL → <title> from the cached link-map crawl (MISS-0216); trailing-slash tolerant. */
export function titleMap(snapshot: LinkMap['snapshot'] | null | undefined) {
  const titles = new Map<string, string>();
  for (const page of snapshot?.pages ?? []) {
    const title = page.title?.replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!title) continue;
    for (const url of [page.url, page.canonical].filter(Boolean) as string[]) {
      if (!titles.has(url)) titles.set(url, title);
      const alt = url.endsWith('/') ? url.slice(0, -1) : `${url}/`;
      if (!titles.has(alt)) titles.set(alt, title);
    }
  }
  return titles;
}

/**
 * Is this stored page URL part of the property? Search Console reports URLs with fragments
 * (#section) and tracking parameters, which the crawler's normalisation would strip or refuse,
 * so only scheme, host and path are checked and the URL itself is used as reported.
 */
export function inProperty(siteUrl: string, raw: string): boolean {
  if (raw.length > 2048) return false;
  try {
    const u = new URL(raw);
    u.hash = '';
    u.search = '';
    return scope(siteUrl).internal(u.href) !== undefined;
  } catch {
    return false;
  }
}

interface Context {
  period: Period;
  previousPeriod: Period;
  comparison: Comparison;
}

@Injectable()
export class ContentService {
  private readonly logger = new Logger(ContentService.name);
  private readonly queryCache = new Map<
    string,
    { at: number; value: unknown }
  >();

  constructor(
    private readonly overview: OverviewService,
    private readonly gsc: GscService,
    @InjectRepository(LinkMap) private readonly maps: Repository<LinkMap>,
    @InjectRepository(DimensionMetric)
    private readonly dims: Repository<DimensionMetric>,
  ) {}

  /**
   * Days of the period whose page data is known: days with page rows, plus days Google itself
   * reports with zero impressions. Search Console returns no page rows for those, so they are
   * real zeros and not a gap. A day without any daily total stays missing.
   */
  private async knownDays(propertyId: number, period: Period) {
    const args = [propertyId, period.start, period.end];
    const [row] = await this.dims.query<{ n: string }[]>(
      `SELECT COUNT(*) n FROM (
         SELECT date FROM dimension_metrics
          WHERE property_id = ? AND dimension = 'page' AND date BETWEEN ? AND ?
         UNION
         SELECT date FROM daily_metrics
          WHERE property_id = ? AND date BETWEEN ? AND ? AND impressions = 0
       ) d`,
      [...args, ...args],
    );
    return Number(row?.n ?? 0);
  }

  private async context(property: Property, period: Period): Promise<Context> {
    const prev = previousPeriod(period);
    const [currentDays, previousDays] = await Promise.all([
      this.knownDays(property.id, period),
      this.knownDays(property.id, prev),
    ]);
    const unreliable = unreliableDimensions(
      parseCoverage(property.coverage),
    ).includes('page');
    return {
      period,
      previousPeriod: prev,
      comparison: comparisonOf(
        daysBetween(period),
        currentDays,
        previousDays,
        unreliable,
        prev,
        period,
      ),
    };
  }

  async content(
    property: Property,
    q: PeriodQuery,
    filters: KeyFilters,
    mode: ContentRequestMode,
    limit: number,
  ) {
    const filter = resolveFilters(filters);
    const period = resolvePeriod(q);
    const ctx = await this.context(property, period);
    const base = { ...ctx, thresholds: DEFAULT_THRESHOLDS, mode };
    if (filter && filter.dimension !== 'page') {
      return {
        ...base,
        unavailable: {
          reason: 'cross_dimension' as const,
          message: `Not available while a ${filter.dimension} filter is active: stored rows are per dimension, so page rows cannot be restricted to the matching ${filter.dimension} rows.`,
        },
      };
    }
    const pageFilter = filter ?? undefined;
    const [cur, prev, map] = await Promise.all([
      this.overview.dimensionRows(property.id, 'page', period, pageFilter),
      ctx.comparison.complete
        ? this.overview.dimensionRows(
            property.id,
            'page',
            ctx.previousPeriod,
            pageFilter,
          )
        : Promise.resolve([]),
      this.maps.findOneBy({
        property_id: property.id,
        workspace_id: property.workspace_id,
      }),
    ]);
    const rows = joinPeriods(
      aggregateByKey(cur),
      aggregateByKey(prev),
      ctx.comparison.complete,
      titleMap(map?.snapshot),
      DEFAULT_THRESHOLDS,
    );
    const totals = {
      current_clicks: rows.reduce((s, r) => s + r.current.clicks, 0),
      previous_clicks: ctx.comparison.complete
        ? rows.reduce((s, r) => s + (r.previous?.clicks ?? 0), 0)
        : null,
      urls: rows.length,
    };
    const filterEcho = pageFilter
      ? { include: pageFilter.include, exclude: pageFilter.exclude }
      : null;

    if (mode === 'summary') {
      const lists = {} as Record<
        ContentMode,
        { rows: ContentRow[]; total: number }
      >;
      for (const m of CONTENT_MODES) {
        const ranked = rank(rows, m);
        lists[m] = {
          rows: ranked.slice(0, SUMMARY_ROWS),
          total: ranked.length,
        };
      }
      return {
        ...base,
        filters: filterEcho,
        totals,
        lists,
        highlights: {
          gain: lists.gaining.rows[0] ?? null,
          loss: lists.losing.rows[0] ?? null,
        },
      };
    }
    const ranked = rank(rows, mode);
    return {
      ...base,
      filters: filterEcho,
      totals,
      rows: ranked.slice(0, limit),
      total: ranked.length,
    };
  }

  private async pageClicks(
    propertyId: number,
    url: string,
    period: Period,
  ): Promise<number> {
    const r = await this.dims
      .createQueryBuilder('m')
      .select('COALESCE(SUM(m.clicks), 0)', 'clicks')
      .where('m.property_id = :propertyId', { propertyId })
      .andWhere("m.dimension = 'page'")
      .andWhere('m.key_hash = MD5(:url)', { url })
      .andWhere('m.date BETWEEN :start AND :end', period)
      .getRawOne<{ clicks: string }>();
    return Number(r?.clicks ?? 0);
  }

  private async pageQueries(
    property: Property,
    url: string,
    period: Period,
  ): Promise<KeyTotals[]> {
    try {
      const rows = await this.gsc.queryPageQueries(
        property.site_url,
        period.start,
        period.end,
        url,
      );
      return aggregateByKey(
        rows.map((r) => ({
          key_text: r.keys[0] ?? '',
          clicks: r.clicks,
          impressions: r.impressions,
          position: r.position,
        })),
      );
    } catch (err) {
      this.logger.warn(
        `page queries failed for property ${property.id}: ${(err as Error).message}`,
      );
      throw new BadGatewayException(
        'Search Console did not return the queries for this page. Try again in a minute.',
      );
    }
  }

  /** Queries contributing most to a page's change (live GSC, cached 1 h). */
  async queries(property: Property, url: string | undefined, q: PeriodQuery) {
    if (!url || !inProperty(property.site_url, url))
      throw new BadRequestException('url must be a full URL of this property');
    const period = resolvePeriod(q);
    const key = JSON.stringify([property.id, url, period]);
    const hit = this.queryCache.get(key);
    if (hit && Date.now() - hit.at < QUERY_CACHE_TTL_MS) return hit.value;

    const ctx = await this.context(property, period);
    const complete = ctx.comparison.complete;
    const cur = await this.pageQueries(property, url, period);
    const prev = complete
      ? await this.pageQueries(property, url, ctx.previousPeriod)
      : [];
    const [curPage, prevPage] = await Promise.all([
      this.pageClicks(property.id, url, period),
      complete
        ? this.pageClicks(property.id, url, ctx.previousPeriod)
        : Promise.resolve(0),
    ]);
    const sum = (rows: KeyTotals[]) => rows.reduce((s, r) => s + r.clicks, 0);
    const coverage = {
      current: queryCoverage(sum(cur), curPage),
      previous: complete ? queryCoverage(sum(prev), prevPage) : null,
    };
    const partial = [coverage.current, coverage.previous].some(
      (c) => c !== null && c < PARTIAL_QUERY_COVERAGE,
    );
    const value = {
      url,
      period,
      previousPeriod: ctx.previousPeriod,
      comparison: ctx.comparison,
      queries: complete
        ? joinQueries(cur, prev, 10)
        : cur.slice(0, 10).map((r) => ({
            query: r.key,
            current: {
              clicks: r.clicks,
              impressions: r.impressions,
              ctr: r.ctr,
              position: r.position,
            },
            previous: null,
            delta_clicks: null,
          })),
      query_coverage: {
        ...coverage,
        partial,
        note: partial
          ? 'Partial: Google hides anonymised (low-volume) queries, so these queries explain only part of the page clicks.'
          : null,
      },
    };
    if (this.queryCache.size >= QUERY_CACHE_MAX) {
      const oldest = this.queryCache.keys().next().value;
      if (oldest !== undefined) this.queryCache.delete(oldest);
    }
    this.queryCache.set(key, { at: Date.now(), value });
    return value;
  }
}
