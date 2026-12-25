# ADR-0013: Content performance widget (top, gaining, losing, opportunity pages)

- Status: accepted (MISS-0220)
- Date: 2026-12-18
- Builds on: ADR-0004 (date × one dimension storage), ADR-0008 (sync coverage), MISS-0216 (link map)

## Context

The property page listed top pages for the current period only. It did not say which URLs
explain a change in clicks or where to look next. Search Console's "Your content" card is the
reference: top pages, gains, losses, then a drill-down.

## Decision

- **Endpoint** `GET /properties/:id/content` (period + the usual filters, `mode`, `limit`).
  `mode=summary` returns 5 rows for each list (top, gaining, losing, opportunities), the
  biggest gain and loss, both periods, the comparison status and the thresholds in one
  response. `mode=<list>&limit≤500` feeds "View all". No per-page request on load.
- **Union before ranking**: page rows of the current and previous period (equal length,
  `previousPeriod`) are aggregated per URL and joined on the union of URLs, then classified,
  ranked and only then sliced. A page that earned clicks only in the previous period is a loss.
- **States**: `new` (no previous impressions), `lost` (no current impressions), `unchanged`,
  `zero` (impressions but no clicks in both), `changed`, `no_history`.
- **Ranking**: top = current clicks. Gaining and losing use the signed absolute click change,
  so a +900 % move from 1 to 10 clicks never leads. The percentage is shown only beside it
  and is null when the baseline is 0.
- **Metrics**: deltas on raw counts; CTR = Σclicks/Σimpressions and its change is shown in
  percentage points; position is impressions-weighted and its delta is current − previous
  (negative = better, worded "better/worse" in the UI).
- **Completeness rule**: every day of both periods must be known (page rows stored, or a daily
  total of zero impressions, for which Google returns no page rows), and the page
  dimension must not be `unreliableDimensions` (ADR-0008). Otherwise every row is
  `no_history`: no delta, no gaining, losing or opportunities, and a banner says which range is
  missing. Missing coverage must never read as a drop. Page rows are stored for
  `GSC_DIMENSION_BACKFILL_DAYS` (90 in production), so comparisons over about 45 days or longer reach
  past the history and are shown without change.
- **Opportunities**: current impressions ≥ 200, CTR down ≥ 1 pp **and** ≥ 20 % relative,
  |position change| ≤ 1, complete comparison. Below 1,000 impressions the row is labelled low
  volume. `est_upside = impressions × CTR lost` is labelled an estimate, never guaranteed
  clicks. Thresholds are returned with the data and printed in the UI.
- **Filters**: a page regex applies. A query, country or device filter makes the widget
  unavailable, like the other breakdowns (ADR-0004: page rows cannot be restricted to a query).
- **Titles** come from the cached link-map crawl (`link_maps.snapshot`, MISS-0216). No
  thumbnails are fetched: the row shows a page-type icon guessed from the path, so no remote
  image is loaded into the app.
- **Query drill-down** `GET /properties/:id/content/queries?url=` is live: query × page is not
  stored, so two Search Console calls (current and previous period, page _equals_ url) run
  only when a row is expanded, cached in memory for 1 h. The URL must belong to the property.
  `query_coverage` = query clicks / stored page clicks; below 90 % it is labelled partial
  (Google hides anonymised queries).
- **Pattern sentence** is a template over the numbers (impressions, CTR, position). It
  describes what moved and says so; it never names a cause.

## Consequences

- One extra request per property page view; the queries call costs Search Console quota only
  on expansion.
- Comparisons longer than the stored page history show no change until the dimension backfill
  window is raised.
- The in-memory query cache is lost on restart (acceptable: it is a cache).
