# ADR-0012: Scheduled re-measure of opportunities

- Status: accepted (MISS-0207)
- Date: 2026-12-03
- Extends: ADR-0005 (Opportunity Inbox)

## Context
The proof that a fix worked arrives about four weeks later, in Search Console data. Until now
that check was a due date on a ticket and a one-off script (Spider opportunity 568 →
YAZZ-0095). `done` meant both "work shipped" and "proven", and the daily scan kept re-flagging
a finding while everyone waited for data.

## Decision
- **Status `monitoring`**: work shipped or diagnosis done, waiting for data. It is not part of
  the `active` filter (open + in progress = work to do) and has its own tab.
- **`opportunities.remeasure_at`** (date): the day the check runs. Entering `monitoring`
  defaults it to today + window + 3 days (the window of the stored evidence, 28 days by
  default; 3 days is the Search Console lag). It can be edited while the item is monitored and
  is cleared when the item leaves `monitoring`. `due_date` keeps its meaning (deadline of the
  work).
- **Window**: the re-measure reads the window that ends 3 days before `remeasure_at`, same
  length as the period that raised the finding. Totals come from `daily_metrics` (property) or
  `dimension_metrics` (page/query): no Search Console call.
- **Verdict** (`remeasure.ts`, pure): one metric against the threshold stored in the evidence.
  - `clicks_drop` / `impressions_drop`: recovered when the metric is above
    `baseline × (1 − drop_ratio)`, i.e. the rule would no longer fire.
  - `low_ctr`: recovered when CTR ≥ `max_ctr`; `manual` when impressions fall under
    `min_impressions` or the position leaves `max_position`.
  - `near_page_one`: recovered when the position is better than `min_position`.
  - cannibalization and the Page indexing rules: `manual` (reminder only).
  - `insufficient_data` when the window is not complete, or the property has no stored data up
    to its end (a sync that is behind).
- **Effect**: recovered → `done`; not recovered / manual → `open`; insufficient data on the due
  day → stays `monitoring`, `remeasure_at` + 7 days, no mail. The result is stored in
  `opportunities.remeasure_result` (JSON) and survives later status changes.
- **Schedule**: daily at 07:45, after the 06:10 sync and the 07:30 scan.
  `POST /opportunities/:id/remeasure` runs the same computation on demand; before the planned
  day it stores the partial figures and changes nothing else.
- **Exactly once**: the item is claimed with
  `UPDATE … WHERE status = 'monitoring' AND remeasure_at = :due` before any event or mail. A
  rerun, a restart or a second instance finds nothing to claim. A crash between the claim and
  the mail loses that mail; it never sends two.
- **Scan guard**: a finding seen again on a monitored item only updates `last_seen_at`: no
  reopen, no evidence refresh, no alert. The baseline of the planned check stays the one the
  user saw when they started monitoring.
- **Mail**: one message to the assignee, or to the workspace admins when there is no usable
  assignee. The Monday digest gets a "Re-measures" section (results of the past week, checks
  due in the next 7 days) only when there is something to show; a week with re-measures but no
  new opportunity is still sent.
- **History**: event types `remeasure_scheduled` ({from, to, default}) and `remeasured`
  ({verdict, summary, manual, window}).

## Consequences
- A verdict never states a cause. Season, a Google update or query demand move the same
  numbers; the UI and the mail say so. Manual actions and security issues have no API and stay
  a human check in Search Console.
- A user who wants a different success criterion than the rule's threshold reads the figures
  in the result and decides by hand; the criterion itself is not configurable per item.
- Not covered yet: link to an external ticket, URL Inspection last crawl in the result,
  query × page reconciliation (not stored, ADR-0004), automatic verdicts for indexing rules.
