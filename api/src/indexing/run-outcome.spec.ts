import {
  describeRunIssue,
  indexingRunStatus,
  isSitemapGone,
  isoWeek,
  syncAlertDedupeKey,
} from './run-outcome';

describe('indexing run outcome', () => {
  it('treats 404 and 410 as a sitemap that is gone', () => {
    expect(isSitemapGone('HTTP 404')).toBe(true);
    expect(isSitemapGone('HTTP 410')).toBe(true);
    expect(isSitemapGone('HTTP 404; HTTP 410')).toBe(true);
  });

  it('does not treat other read problems as gone', () => {
    expect(isSitemapGone(null)).toBe(false);
    expect(isSitemapGone('')).toBe(false);
    expect(isSitemapGone('HTTP 500')).toBe(false);
    expect(isSitemapGone('timeout of 15000ms exceeded')).toBe(false);
    expect(isSitemapGone('HTTP 404; HTTP 503')).toBe(false);
  });

  it('keeps a run ok when the only finding is a missing sitemap', () => {
    const details = {
      sitemap_errors: [],
      sitemap_missing: ['https://www.example.com/faq-sitemap.xml: HTTP 404'],
      stop_reason: null,
    };
    expect(indexingRunStatus(details)).toBe('ok');
    expect(describeRunIssue(details)).toBeNull();
  });

  it('marks a run partial, with a reason, when a sitemap cannot be read', () => {
    const details = {
      sitemap_errors: ['https://www.example.com/post-sitemap.xml: HTTP 500'],
      stop_reason: null,
    };
    expect(indexingRunStatus(details)).toBe('partial');
    expect(describeRunIssue(details)).toBe(
      'sitemap could not be read: https://www.example.com/post-sitemap.xml: HTTP 500',
    );
  });

  it('describes API stops', () => {
    expect(indexingRunStatus({ stop_reason: 'quota' })).toBe('partial');
    expect(describeRunIssue({ stop_reason: 'quota' })).toBe(
      'URL Inspection quota reached',
    );
    expect(describeRunIssue({ stop_reason: 'permission_denied' })).toBe(
      'Search Console refused access',
    );
    expect(describeRunIssue(null)).toBeNull();
  });

  it('gives the reason for runs stored before the reason was saved', () => {
    // shape of run 1811 (iptv-kings.com, 2026-12-14): status partial, error NULL
    const stored = {
      sitemap_errors: ['https://www.iptv-kings.com/faq-sitemap.xml: HTTP 404'],
      stop_reason: null,
    };
    expect(describeRunIssue(stored)).toContain('faq-sitemap.xml: HTTP 404');
  });
});

describe('sync alert dedupe key', () => {
  const run = (over: Record<string, unknown>) => ({
    id: 1,
    property_id: 15,
    kind: 'indexing',
    status: 'partial',
    started_at: new Date('2026-12-14T05:00:00Z'),
    ...over,
  });

  it('computes ISO weeks', () => {
    expect(isoWeek(new Date('2026-12-14T05:00:00Z'))).toBe('2026-W51');
    expect(isoWeek(new Date('2026-12-20T23:00:00Z'))).toBe('2026-W51');
    expect(isoWeek(new Date('2026-12-21T00:00:00Z'))).toBe('2026-W52');
    expect(isoWeek(new Date('2027-01-01T12:00:00Z'))).toBe('2026-W53');
  });

  it('is the same for two partial runs with the same cause in one week', () => {
    const a = syncAlertDedupeKey(run({ id: 1811 }), 'quota');
    const b = syncAlertDedupeKey(
      run({ id: 1850, started_at: new Date('2026-12-16T05:00:00Z') }),
      'quota',
    );
    expect(a).toBe(b);
  });

  it('changes with the cause, the week, the property and the kind', () => {
    const base = syncAlertDedupeKey(run({}), 'quota');
    expect(syncAlertDedupeKey(run({}), 'other cause')).not.toBe(base);
    expect(
      syncAlertDedupeKey(
        run({ started_at: new Date('2026-12-22T05:00:00Z') }),
        'quota',
      ),
    ).not.toBe(base);
    expect(syncAlertDedupeKey(run({ property_id: 7 }), 'quota')).not.toBe(base);
    expect(syncAlertDedupeKey(run({ kind: 'incremental' }), 'quota')).not.toBe(
      base,
    );
  });

  it('keeps one alert per failed run', () => {
    expect(syncAlertDedupeKey(run({ id: 42, status: 'failed' }), 'boom')).toBe(
      'sync_run:42',
    );
  });
});
