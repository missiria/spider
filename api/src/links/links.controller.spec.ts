import { emptyCrawlReason } from './links.controller';

describe('empty crawl reason', () => {
  it('names a firewall or CDN block when most pages were refused', () => {
    expect(emptyCrawlReason([403, 403, 404])).toMatch(
      /refused the crawler \(HTTP 403\).*Spider-LinkMap\/1\.0/,
    );
    expect(emptyCrawlReason([429])).toMatch(/HTTP 429/);
  });
  it('falls back to a generic message otherwise', () => {
    expect(emptyCrawlReason([404, 500, 0])).toMatch(/No page returned/);
    expect(emptyCrawlReason([])).toMatch(/No page returned/);
  });
});
