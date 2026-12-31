import {
  mergeFragmentQueryPages,
  mergeFragmentRows,
  normalizeKey,
  stripFragment,
} from './identity';

const row = (
  key: string,
  clicks: number,
  impressions: number,
  position: number,
) => ({
  key,
  clicks,
  impressions,
  ctr: impressions ? clicks / impressions : 0,
  position,
});

describe('opportunity identity (MITP-2015)', () => {
  it('strips the #fragment of a page address and nothing else', () => {
    expect(stripFragment('https://a.com/p/#12-why')).toBe('https://a.com/p/');
    expect(stripFragment('https://a.com/p/')).toBe('https://a.com/p/');
    // case, trailing slash and query string are different URLs for Google
    expect(normalizeKey('page', 'https://A.com/P?x=1#top')).toBe(
      'https://A.com/P?x=1',
    );
    expect(normalizeKey('page', 'https://a.com/p')).not.toBe(
      normalizeKey('page', 'https://a.com/p/'),
    );
  });

  it('leaves queries and property keys untouched', () => {
    expect(normalizeKey('query', 'c# tutorial')).toBe('c# tutorial');
    expect(normalizeKey('property', '')).toBe('');
  });

  it('counts section rows into their page: sums, CTR and weighted position', () => {
    const out = mergeFragmentRows([
      row('https://a.com/p/', 30, 1000, 4),
      row('https://a.com/other/', 1, 10, 9),
      row('https://a.com/p/#a', 10, 600, 6),
      row('https://a.com/p/#b', 0, 400, 10),
    ]);
    expect(out).toHaveLength(2);
    const p = out.find((r) => r.key === 'https://a.com/p/')!;
    expect(p.clicks).toBe(40);
    expect(p.impressions).toBe(2000);
    expect(p.ctr).toBeCloseTo(0.02);
    expect(p.position).toBeCloseTo((4 * 1000 + 6 * 600 + 10 * 400) / 2000);
    expect(out[1]).toEqual(row('https://a.com/other/', 1, 10, 9));
  });

  it('keeps a page that only exists as section rows, under the page address', () => {
    const out = mergeFragmentRows([row('https://a.com/p/#a', 0, 0, 7)]);
    expect(out).toEqual([row('https://a.com/p/', 0, 0, 7)]);
  });

  it('returns the same array when there is nothing to merge', () => {
    const rows = [row('https://a.com/p/', 1, 2, 3)];
    expect(mergeFragmentRows(rows)).toBe(rows);
  });

  it('merges query × page rows per query', () => {
    const out = mergeFragmentQueryPages([
      {
        query: 'q1',
        page: 'https://a.com/p/',
        clicks: 5,
        impressions: 400,
        position: 4,
      },
      {
        query: 'q1',
        page: 'https://a.com/p/#a',
        clicks: 0,
        impressions: 400,
        position: 6,
      },
      {
        query: 'q2',
        page: 'https://a.com/p/#a',
        clicks: 1,
        impressions: 10,
        position: 2,
      },
    ]);
    expect(out).toEqual([
      {
        query: 'q1',
        page: 'https://a.com/p/',
        clicks: 5,
        impressions: 800,
        position: 5,
      },
      {
        query: 'q2',
        page: 'https://a.com/p/',
        clicks: 1,
        impressions: 10,
        position: 2,
      },
    ]);
  });
});
