"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { toast } from "react-toastify";
import { ExternalLink } from "lucide-react";
import { AiPromptButton } from "@/components/AiPromptButton";
import { AppShell } from "@/components/AppShell";
import { Button, Card, DeltaBadge, ErrorBox, KpiCard, Spinner } from "@/components/ui";
import { errorMessage, getOpportunity, getProperties, listUsers, remeasureOpportunity, updateOpportunity } from "@/lib/api";
import { formatDate, formatDateTime, formatInt, formatPct, formatPosition } from "@/lib/format";
import { VARIANT_LABELS, type PromptVariant } from "@/lib/aiPrompt";
import { confidenceLabel, isRemeasureDue, PRIORITY_LABELS, priorityTone, RULE_LABELS, STATUS_LABELS, statusTone, subjectLabel, VERDICT_LABELS, verdictTone } from "@/lib/opportunities";
import type { MetricTotals, OpportunityDetail, OpportunityEvent, OpportunityObservation, OpportunityPriority, OpportunityStatus, PropertyRow, RemeasureResult, RemeasureVerdict, User } from "@/lib/types";

function describeEvent(e: OpportunityEvent, users: Map<number, string>): string {
  const who = e.user_id ? (users.get(e.user_id) ?? `user #${e.user_id}`) : "Scanner";
  const p = e.payload ?? {};
  switch (e.type) {
    case "created":
      return `${who} created this opportunity (score ${String(p.score)})`;
    case "evidence_updated":
      return `${who} refreshed the evidence (score ${String(p.score)})`;
    case "status":
      return `${who} changed status ${String(p.from)} → ${String(p.to)}${p.reason ? ` (${String(p.reason)})` : ""}`;
    case "priority":
      return `${who} changed priority ${String(p.from)} → ${String(p.to)}`;
    case "assignee":
      return `${who} ${p.to ? `assigned to ${users.get(Number(p.to)) ?? `user #${String(p.to)}`}` : "removed the assignee"}`;
    case "due_date":
      return `${who} set the due date to ${p.to ? String(p.to) : "none"}`;
    case "note":
      return `${who}: ${String(p.text)}`;
    case "remeasure_scheduled":
      return p.to ? `${who} planned the re-measure for ${String(p.to)}${p.default ? " (default: one full window plus the Search Console lag)" : ""}` : `${who} cancelled the planned re-measure`;
    case "remeasured":
      return `${p.manual ? who : "Spider"} re-measured: ${VERDICT_LABELS[p.verdict as RemeasureVerdict]?.toLowerCase() ?? String(p.verdict)}${p.next_remeasure_at ? `, next try on ${String(p.next_remeasure_at)}` : ""}`;
    case "merged":
      return `Spider merged a duplicate card into this one: ${String(p.old_key_text)} (was ${String(p.old_status)})`;
    case "episode_started":
      return `Detected again after ${String(p.gap_days)} days${p.reopened ? " (reopened)" : ""}: episode ${String(p.episode)} starts`;
    case "ai_prompt_copied":
      return `${who} copied the AI prompt (${VARIANT_LABELS[p.variant as PromptVariant] ?? "prompt"}, ${String(p.lang ?? "en").toUpperCase()})`;
    default:
      return `${who}: ${String(e.type)}`;
  }
}

function Totals({ t }: { t: MetricTotals }) {
  return (
    <span className="tabular">
      {formatInt(t.clicks)} clicks · {formatInt(t.impressions)} impr. · {formatPct(t.ctr)} · pos {formatPosition(t.position)}
    </span>
  );
}

function PartialTotals({ t }: { t: Partial<MetricTotals> | null }) {
  if (!t) return <span className="text-muted">no data</span>;
  const parts: string[] = [];
  if (typeof t.clicks === "number") parts.push(`${formatInt(t.clicks)} clicks`);
  if (typeof t.impressions === "number") parts.push(`${formatInt(t.impressions)} impr.`);
  if (typeof t.ctr === "number") parts.push(formatPct(t.ctr));
  if (typeof t.position === "number" && t.position > 0) parts.push(`pos ${formatPosition(t.position)}`);
  return <span className="tabular">{parts.join(" · ") || "no data"}</span>;
}

function targetText(t: NonNullable<RemeasureResult["target"]>): string {
  const value = t.metric === "ctr" ? formatPct(t.value) : t.metric === "position" ? formatPosition(t.value) : formatInt(t.value);
  return t.comparator === "gte" ? `${value} ${t.metric === "ctr" ? "CTR" : t.metric} or more` : `position better than ${value}`;
}

/** MISS-0207: last re-measure. A metric against a threshold, never a diagnosed cause. */
function RemeasureCard({ r }: { r: RemeasureResult }) {
  const partial = r.after.days_available < r.after.window_days;
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-medium">Re-measure</h2>
        <span className={`rounded-md px-1.5 py-0.5 text-xs font-medium ${verdictTone(r.verdict)}`}>{VERDICT_LABELS[r.verdict]}</span>
        <span className="text-xs text-muted">{r.manual ? "run by hand" : "scheduled run"} · {formatDateTime(r.measured_at)}</span>
      </div>
      <p className="mt-2 text-sm">{r.summary}</p>
      <div className="mt-3 space-y-2 text-sm">
        {r.baseline.totals && (
          <div>
            <span className="text-muted">Before{r.baseline.period ? ` (${r.baseline.period.start} → ${r.baseline.period.end})` : ""}: </span>
            <PartialTotals t={r.baseline.totals} />
          </div>
        )}
        {r.flagged.totals && (
          <div>
            <span className="text-muted">Flagged{r.flagged.period ? ` (${r.flagged.period.start} → ${r.flagged.period.end})` : ""}: </span>
            <PartialTotals t={r.flagged.totals} />
          </div>
        )}
        <div>
          <span className="text-muted">Now ({r.after.period.start} → {r.after.period.end}{partial ? `, ${r.after.days_available} of ${r.after.window_days} days` : ""}): </span>
          <PartialTotals t={r.after.totals} />
        </div>
        {r.target && <div className="text-muted">Line for “recovered”: {targetText(r.target)}{r.target.baseline !== null && r.target.comparator === "gte" && r.target.metric !== "ctr" ? ` (baseline ${formatInt(r.target.baseline)})` : ""}.</div>}
      </div>
      <p className="mt-3 text-xs text-muted">This compares one metric with the threshold that raised the finding. It does not prove the cause: season, a Google update or query demand can move the same numbers. Manual actions and security issues are only visible in Search Console.</p>
    </Card>
  );
}

/** Page indexing evidence (MITP-0833): says which source the numbers come from. */
function IndexingEvidence({ o }: { o: OpportunityDetail }) {
  const ev = o.evidence as {
    source?: string;
    report_date?: string | null;
    previous_report_date?: string | null;
    reason?: string;
    reason_source?: string | null;
    pages?: number;
    sitemap_pages?: number;
    scope?: string;
    previous_pages?: number;
    indexed?: number;
    previous_indexed?: number;
    examples?: string[];
    examples_partial?: boolean | null;
    history?: { report_date: string; pages: number }[];
    url?: string;
    sitemap?: string | null;
    coverage_state?: string | null;
    verdict?: string | null;
    inspected_at?: string;
    links?: { search_console?: string; inspect?: string };
  };
  if (ev.source !== "gsc_export" && ev.source !== "url_inspection_api") return null;
  const link = ev.links?.search_console ?? ev.links?.inspect;
  return (
    <div className="space-y-3">
      <div className="text-muted">
        {ev.source === "gsc_export" ? "Search Console Page indexing report (uploaded export)" : "Search Console URL Inspection API (Google index)"}
        {ev.report_date && <> · report of <span className="tabular">{ev.report_date}</span></>}
        {ev.previous_report_date && <> vs <span className="tabular">{ev.previous_report_date}</span></>}
        {ev.inspected_at && <> · inspected <span className="tabular">{String(ev.inspected_at).slice(0, 10)}</span></>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {typeof ev.pages === "number" && <KpiCard label={ev.source !== "url_inspection_api" ? "Affected pages" : ev.scope === "not_in_sitemap" ? "Pages outside sitemaps" : "Sitemap URLs"} value={formatInt(ev.pages)} hint={typeof ev.previous_pages === "number" ? `prev ${formatInt(ev.previous_pages)}` : ev.sitemap_pages ? `+ ${formatInt(ev.sitemap_pages)} in sitemaps (separate item)` : undefined} />}
        {typeof ev.indexed === "number" && <KpiCard label="Indexed pages" value={formatInt(ev.indexed)} hint={typeof ev.previous_indexed === "number" ? `prev ${formatInt(ev.previous_indexed)}` : undefined} />}
        {ev.coverage_state !== undefined && <KpiCard label="Coverage state" value={ev.coverage_state ?? "—"} hint={ev.verdict ?? undefined} />}
      </div>
      {ev.reason && (
        <div>
          Google reason: <strong>{ev.reason}</strong>
          {ev.reason_source && <span className="text-muted"> (source: {ev.reason_source})</span>}
        </div>
      )}
      {ev.sitemap && <div className="break-all text-muted">Listed in {ev.sitemap}</div>}
      {ev.history && ev.history.length > 0 && (
        <div className="text-muted">
          In consecutive reports: {ev.history.map((h) => `${h.report_date} (${formatInt(h.pages)})`).join(" · ")}
        </div>
      )}
      {ev.examples && ev.examples.length > 0 && (
        <div>
          <div className="mb-1 font-medium">
            Example URLs{ev.examples_partial ? " (partial list: 1,000-row export limit)" : ""}
          </div>
          <ul className="space-y-0.5">
            {ev.examples.map((u) => (
              <li key={u} className="break-all">
                <a href={u} target="_blank" rel="noreferrer" className="hover:text-primary">{u}</a>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap gap-4">
        {ev.coverage_state && !ev.url ? (
          <Link href={`/properties/${o.property_id}/indexing/urls?coverage=${encodeURIComponent(ev.coverage_state)}&in_sitemap=1`} className="text-primary hover:underline">Open the {typeof ev.pages === "number" ? formatInt(ev.pages) : ""} URLs in Spider</Link>
        ) : (
          <Link href={`/properties/${o.property_id}/indexing`} className="text-primary hover:underline">Open Page indexing in Spider</Link>
        )}
        {link && (
          <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
            Open in Search Console <ExternalLink className="h-3 w-3" aria-hidden />
          </a>
        )}
      </div>
    </div>
  );
}

function Evidence({ o, propertyUrl }: { o: OpportunityDetail; propertyUrl?: string }) {
  const ev = o.evidence as {
    period?: { start: string; end: string };
    previous?: { start: string; end: string };
    current?: Partial<MetricTotals> & { key?: string };
    previous_metrics?: unknown;
    drop?: number;
    potential_clicks?: number;
    query_impressions?: number;
    competing?: { page: string; clicks: number; impressions: number; share: number; position: number }[];
    threshold?: Record<string, unknown>;
  };
  const prev = (o.evidence as { previous?: unknown }).previous;
  const prevTotals = prev && typeof prev === "object" && "clicks" in (prev as object) ? (prev as MetricTotals) : null;
  const prevPeriod = ev.previous && "start" in ev.previous ? ev.previous : null;
  return (
    <div className="space-y-3 text-sm">
      {ev.period && (
        <div className="text-muted">
          Period <span className="tabular">{ev.period.start} → {ev.period.end}</span>
          {prevPeriod && <> vs <span className="tabular">{prevPeriod.start} → {prevPeriod.end}</span></>}
        </div>
      )}
      {ev.current && "clicks" in ev.current && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KpiCard label="Clicks" value={formatInt(ev.current.clicks ?? 0)} delta={prevTotals && prevTotals.clicks ? ((ev.current.clicks ?? 0) - prevTotals.clicks) / prevTotals.clicks : undefined} hint={prevTotals ? `prev ${formatInt(prevTotals.clicks)}` : undefined} />
          <KpiCard label="Impressions" value={formatInt(ev.current.impressions ?? 0)} delta={prevTotals && prevTotals.impressions ? ((ev.current.impressions ?? 0) - prevTotals.impressions) / prevTotals.impressions : undefined} hint={prevTotals ? `prev ${formatInt(prevTotals.impressions)}` : undefined} />
          <KpiCard label="CTR" value={formatPct(ev.current.ctr ?? 0)} />
          <KpiCard label="Position" value={formatPosition(ev.current.position ?? 0)} />
        </div>
      )}
      {typeof ev.potential_clicks === "number" && <div>Potential: about <strong>{formatInt(ev.potential_clicks)}</strong> extra clicks per period if CTR reached 3%.</div>}
      {ev.competing && (
        <div>
          <div className="mb-1 font-medium">Pages competing for this query ({formatInt(ev.query_impressions ?? 0)} impressions)</div>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
                <th className="py-1 pr-3 font-medium">Page</th>
                <th className="py-1 pr-3 text-right font-medium">Share</th>
                <th className="py-1 pr-3 text-right font-medium">Clicks</th>
                <th className="py-1 pr-3 text-right font-medium">Impr.</th>
                <th className="py-1 text-right font-medium">Pos.</th>
              </tr>
            </thead>
            <tbody>
              {ev.competing.map((c) => (
                <tr key={c.page} className="border-b border-border/60">
                  <td className="break-all py-1 pr-3">
                    <a href={c.page} target="_blank" rel="noreferrer" className="hover:text-primary">{c.page}</a>
                  </td>
                  <td className="tabular py-1 pr-3 text-right">{formatPct(c.share, 0)}</td>
                  <td className="tabular py-1 pr-3 text-right">{formatInt(c.clicks)}</td>
                  <td className="tabular py-1 pr-3 text-right">{formatInt(c.impressions)}</td>
                  <td className="tabular py-1 text-right">{formatPosition(c.position)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <IndexingEvidence o={o} />
      {ev.threshold && (
        <div className="text-xs text-muted">
          Threshold used: <code className="rounded bg-surface-muted px-1">{JSON.stringify(ev.threshold)}</code> — adjust in Settings → Opportunity rules.
        </div>
      )}
      {o.subject === "page" && (
        <a href={o.key_text} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
          Open the page <ExternalLink className="h-3 w-3" aria-hidden />
        </a>
      )}
      {o.subject === "query" && propertyUrl && (
        <a href={`https://www.google.com/search?q=${encodeURIComponent(`site:${propertyUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "")} "${o.key_text}"`)}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
          View in Google <ExternalLink className="h-3 w-3" aria-hidden />
        </a>
      )}
    </div>
  );
}

/** Clicks / impressions of one side of an observation, when the scan stored them. */
function observedTotals(v: unknown): Partial<MetricTotals> | null {
  if (!v || typeof v !== "object") return null;
  const t = v as Partial<MetricTotals>;
  return typeof t.clicks === "number" || typeof t.impressions === "number" ? t : null;
}

/**
 * MITP-2015: what each scan measured, newest first, grouped by episode. An issue that
 * went away and came back shows as a new episode here instead of a new card.
 */
function ScanHistory({ observations }: { observations: OpportunityObservation[] }) {
  if (!observations.length) return null;
  const latestId = observations[observations.length - 1].id;
  const episodes = [...new Set(observations.map((o) => o.episode))].sort((a, b) => b - a);
  return (
    <Card className="p-5">
      <h2 className="font-medium">Scan history</h2>
      <p className="mt-1 text-xs text-muted">
        One line per day a scan detected this issue, newest first.
        {episodes.length > 1 && " A new episode starts when the issue comes back after it stopped being detected."}
      </p>
      {episodes.map((ep) => {
        const rows = observations.filter((o) => o.episode === ep).slice().reverse();
        const first = rows[rows.length - 1].observed_on;
        const last = rows[0].observed_on;
        return (
          <div key={ep} className="mt-4">
            {episodes.length > 1 && (
              <h3 className="text-sm font-medium">
                Episode {ep} <span className="font-normal text-muted">· {formatDate(first)}{last !== first ? ` → ${formatDate(last)}` : ""} · {rows.length} {rows.length === 1 ? "day" : "days"}</span>
              </h3>
            )}
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted">
                    <th className="py-1 pr-3 font-medium">Scan</th>
                    <th className="py-1 pr-3 font-medium">Window compared</th>
                    <th className="py-1 pr-3 font-medium">Measured</th>
                    <th className="py-1 text-right font-medium">Score</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((o) => {
                    const current = observedTotals(o.metrics?.current);
                    const previous = observedTotals(o.metrics?.previous);
                    return (
                      <tr key={o.id} className="border-b border-border/60 align-top">
                        <td className="whitespace-nowrap py-1.5 pr-3">
                          {formatDate(o.observed_on)}
                          {o.id === latestId && <span className="ml-2 rounded-md bg-surface-muted px-1.5 py-0.5 text-xs font-medium">Latest</span>}
                        </td>
                        <td className="whitespace-nowrap py-1.5 pr-3 text-muted">{o.period_start && o.period_end ? `${o.period_start} → ${o.period_end}` : "–"}</td>
                        <td className="py-1.5 pr-3">
                          <div>{o.title}</div>
                          {o.metrics ? (
                            (current || previous) && (
                              <div className="text-xs text-muted">
                                {previous && <>Before: <PartialTotals t={previous} /> · </>}
                                {current && <>Now: <PartialTotals t={current} /></>}
                              </div>
                            )
                          ) : (
                            <div className="text-xs text-muted">Metrics not recorded for this day</div>
                          )}
                        </td>
                        <td className="tabular py-1.5 text-right">{o.score}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </Card>
  );
}

export default function OpportunityPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = Number(params.id);
  const [data, setData] = useState<OpportunityDetail | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [property, setProperty] = useState<PropertyRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await getOpportunity(id);
      setData(d);
      setError(null);
      // MITP-2015: this card was merged into another one: go to the record that lives on
      if (d.id !== id) router.replace(`/opportunities/${d.id}`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [id, router]);

  useEffect(() => {
    void load();
    listUsers().then((r) => setUsers(r.items)).catch(() => undefined);
  }, [load]);

  useEffect(() => {
    if (!data) return;
    getProperties().then((r) => setProperty(r.items.find((p) => p.id === data.property_id) ?? null)).catch(() => undefined);
  }, [data]);

  const patch = async (body: Parameters<typeof updateOpportunity>[1]) => {
    setBusy(true);
    try {
      setData(await updateOpportunity(id, body));
      if (body.note) setNote("");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const remeasureNow = async () => {
    setBusy(true);
    try {
      const r = await remeasureOpportunity(id);
      setData(r.opportunity);
      const v = r.opportunity.remeasure_result?.verdict;
      if (!r.applied) toast.info("This re-measure was already processed.");
      else if (v === "insufficient_data") toast.info("Not enough data yet: the planned date is kept.");
      else if (v) toast.success(`Re-measure: ${VERDICT_LABELS[v].toLowerCase()}`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (error) return <AppShell><ErrorBox message={error} /></AppShell>;
  if (!data) return <AppShell><Spinner /></AppShell>;

  const userMap = new Map(users.map((u) => [u.id, u.name]));

  return (
    <AppShell>
      <Link href="/opportunities" className="text-sm text-muted hover:text-primary">← Opportunities</Link>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className={`rounded-md px-1.5 py-0.5 font-medium ${priorityTone(data.priority)}`}>{PRIORITY_LABELS[data.priority]}</span>
            <span className={`rounded-md px-1.5 py-0.5 font-medium ${statusTone(data.status)}`}>{STATUS_LABELS[data.status]}</span>
            <span className="rounded-md bg-surface-muted px-1.5 py-0.5 text-muted">{RULE_LABELS[data.rule]}</span>
            <span className="text-muted">{confidenceLabel(data.confidence)} · score {data.score}</span>
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">{data.title}</h1>
          <div className="mt-1 text-sm text-muted">
            <Link href={`/properties/${data.property_id}`} className="hover:text-primary">{property?.display_name ?? `Property #${data.property_id}`}</Link>
            {" · "}
            <span title={data.key_text}>{subjectLabel(data.subject, data.key_text)}</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <AiPromptButton opportunity={data} property={property} users={userMap} />
          {(data.status === "open" || data.status === "in_progress") && <Button variant="secondary" onClick={() => patch({ status: "monitoring" })} disabled={busy} title="The work is shipped: wait for Search Console data, then re-measure">Start monitoring</Button>}
          {data.status !== "done" && <Button onClick={() => patch({ status: "done" })} disabled={busy}>Mark done</Button>}
          {data.status !== "dismissed" && <Button variant="secondary" onClick={() => patch({ status: "dismissed" })} disabled={busy}>Dismiss</Button>}
          {(data.status === "done" || data.status === "dismissed" || data.status === "monitoring") && <Button variant="secondary" onClick={() => patch({ status: "open" })} disabled={busy}>Reopen</Button>}
        </div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card className="p-5">
            <h2 className="font-medium">Why this was flagged</h2>
            <p className="mt-2 text-sm">{data.reason}</p>
            <h2 className="mt-4 font-medium">Suggested action</h2>
            <p className="mt-2 text-sm">{data.suggested_action}</p>
          </Card>
          <Card className="p-5">
            <h2 className="mb-3 font-medium">Evidence</h2>
            <Evidence o={data} propertyUrl={property?.site_url} />
          </Card>
          <ScanHistory observations={data.observations ?? []} />
          {(data.merged_from?.length ?? 0) > 0 && (
            <Card className="p-5">
              <h2 className="font-medium">Merged cards</h2>
              <p className="mt-1 text-sm text-muted">
                {data.merged_from!.length === 1 ? "One earlier card" : `${data.merged_from!.length} earlier cards`} for this same page {data.merged_from!.length === 1 ? "was" : "were"} merged into this one. Their notes, status changes and scan days are in the history here; their old links open this card.
              </p>
              <ul className="mt-2 space-y-1 text-xs text-muted">
                {data.merged_from!.map((m) => (
                  <li key={m.old_id} className="break-all">#{m.old_id} · {m.old_key_text} · was {m.old_status}</li>
                ))}
              </ul>
            </Card>
          )}
          {data.remeasure_result && <RemeasureCard r={data.remeasure_result} />}
          {data.impact && (
            <Card className="p-5">
              <h2 className="font-medium">Before / after completion ({data.impact.window_days} days each side of {data.impact.completed_on})</h2>
              <div className="mt-3 space-y-2 text-sm">
                <div>
                  <span className="text-muted">Before ({data.impact.before.period.start} → {data.impact.before.period.end}): </span>
                  <Totals t={data.impact.before.totals} />
                </div>
                <div>
                  <span className="text-muted">After ({data.impact.after.period.start} → {data.impact.after.period.end}): </span>
                  {data.impact.after.totals ? (
                    <>
                      <Totals t={data.impact.after.totals} />{" "}
                      <DeltaBadge value={data.impact.before.totals.clicks ? (data.impact.after.totals.clicks - data.impact.before.totals.clicks) / data.impact.before.totals.clicks : null} />
                    </>
                  ) : (
                    <span className="text-muted">no data yet</span>
                  )}
                </div>
                {data.impact.note && <div className="text-xs text-muted">{data.impact.note}</div>}
              </div>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <Card className="p-5">
            <h2 className="font-medium">Tracking</h2>
            <div className="mt-3 grid gap-3 text-sm">
              <label className="block">
                <span className="text-muted">Status</span>
                <select value={data.status} disabled={busy} onChange={(e) => patch({ status: e.target.value as OpportunityStatus })} className="mt-1 w-full rounded-md border border-border bg-surface px-2 py-1.5 outline-none focus:border-primary">
                  {Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="text-muted">Priority</span>
                <select value={data.priority} disabled={busy} onChange={(e) => patch({ priority: e.target.value as OpportunityPriority })} className="mt-1 w-full rounded-md border border-border bg-surface px-2 py-1.5 outline-none focus:border-primary">
                  {Object.entries(PRIORITY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="text-muted">Assignee</span>
                <select value={data.assignee_id ?? ""} disabled={busy} onChange={(e) => patch({ assignee_id: e.target.value ? Number(e.target.value) : null })} className="mt-1 w-full rounded-md border border-border bg-surface px-2 py-1.5 outline-none focus:border-primary">
                  <option value="">Unassigned</option>
                  {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="text-muted">Due date</span>
                <input type="date" value={data.due_date ?? ""} disabled={busy} onChange={(e) => patch({ due_date: e.target.value || null })} className="mt-1 w-full rounded-md border border-border px-2 py-1.5 outline-none focus:border-primary" />
              </label>
              {data.status === "monitoring" && (
                <div className="rounded-md border border-border p-3">
                  <label className="block">
                    <span className="text-muted">Re-measure on</span>
                    <input type="date" value={data.remeasure_at ?? ""} disabled={busy} onChange={(e) => e.target.value && patch({ remeasure_at: e.target.value })} className="mt-1 w-full rounded-md border border-border px-2 py-1.5 outline-none focus:border-primary" />
                  </label>
                  <p className="mt-2 text-xs text-muted">
                    {isRemeasureDue(data.remeasure_at, data.status) ? "Due: the daily job runs it at 07:45." : "Spider compares a fresh window with the baseline on that day, then emails the result."} The scan leaves this item alone meanwhile.
                  </p>
                  <Button variant="secondary" onClick={remeasureNow} disabled={busy} className="mt-2">Re-measure now</Button>
                </div>
              )}
              <div className="text-xs text-muted">
                First seen {formatDateTime(data.first_seen_at)} · last seen {formatDateTime(data.last_seen_at)}
                {data.completed_at && <> · completed {formatDateTime(data.completed_at)}</>}
              </div>
            </div>
          </Card>
          <Card className="p-5">
            <h2 className="font-medium">Notes and history</h2>
            <form
              className="mt-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (note.trim()) void patch({ note });
              }}
            >
              <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="Add a note…" className="w-full rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary" />
              <Button type="submit" variant="secondary" disabled={busy || !note.trim()} className="mt-2">Add note</Button>
            </form>
            <ol className="mt-4 space-y-2 text-sm">
              {/* MITP-2015: per-scan refreshes are in Scan history, not repeated here */}
              {data.events.filter((e) => e.type !== "evidence_updated").slice().reverse().map((e) => (
                <li key={e.id} className="border-l-2 border-border pl-3">
                  <div>{describeEvent(e, userMap)}</div>
                  <div className="text-xs text-muted">{formatDateTime(e.created_at)}</div>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </AppShell>
  );
}
