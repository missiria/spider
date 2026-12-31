"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "react-toastify";
import { RefreshCw, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { Avatar } from "@/components/Avatar";
import { ScanResultsDialog } from "@/components/ScanResultsDialog";
import { TablePagination } from "@/components/TablePagination";
import { Button, Card, EmptyState, ErrorBox, Spinner } from "@/components/ui";
import { errorMessage, getProperties, listOpportunities, listUsers, runScan, updateOpportunity, type OpportunityFilter } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/format";
import { confidenceLabel, DEFAULT_OPPORTUNITY_FILTER, DEFAULT_OPPORTUNITY_PAGING, isOverdue, PRIORITY_LABELS, priorityTone, RULE_LABELS, sanitizeOpportunityFilter, sanitizeOpportunityPaging, STATUS_LABELS, STATUS_TABS, statusTone, SUBJECT_LABELS, subjectLabel, isRemeasureDue, VERDICT_LABELS } from "@/lib/opportunities";
import { sameFilter } from "@/lib/persistedFilter";
import { assignmentSummary, noNewSummary, plural } from "@/lib/scanResults";
import { usePersistedFilter } from "@/lib/usePersistedFilter";
import type { Opportunity, OpportunityList, OpportunityPriority, OpportunityStatus, PropertyRow, ScanAssignmentResult, ScanResult, User } from "@/lib/types";

const FILTER_NAME = "opportunities";
const PAGING_NAME = "opportunities:paging";

export default function OpportunitiesPage() {
  // remembered for the login session: survives the detail view, other sections and a reload (MISS-0189)
  const { value: filter, setValue: setFilterRaw, reset: resetFilterRaw, ready: filterReady } = usePersistedFilter<OpportunityFilter>(FILTER_NAME, DEFAULT_OPPORTUNITY_FILTER, sanitizeOpportunityFilter);
  // page and rows per page, remembered the same way so "← Opportunities" lands on the page left (MISS-0197)
  const { value: paging, setValue: setPaging, ready: pagingReady } = usePersistedFilter(PAGING_NAME, DEFAULT_OPPORTUNITY_PAGING, sanitizeOpportunityPaging);
  const ready = filterReady && pagingReady;
  const firstPage = useCallback(() => setPaging((p) => (p.page === 1 ? p : { ...p, page: 1 })), [setPaging]);
  // a filter chosen by the user restarts at page 1
  const setFilter = useCallback(
    (next: (f: OpportunityFilter) => OpportunityFilter) => {
      setFilterRaw(next);
      firstPage();
    },
    [setFilterRaw, firstPage],
  );
  const resetFilter = () => {
    resetFilterRaw();
    firstPage();
  };
  const [data, setData] = useState<OpportunityList | null>(null);
  const [properties, setProperties] = useState<PropertyRow[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  // ids of the loaded options; null until (and unless) the request succeeds
  const [propertyIds, setPropertyIds] = useState<number[] | null>(null);
  const [userIds, setUserIds] = useState<number[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | "scan" | null>(null);
  // MISS-0203: the last manual scan that created items, shown in the assignment modal
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const scanning = useRef(false);
  const scanButton = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await listOpportunities(filter, paging);
      setData(res);
      setError(null);
      // the list shrank under the remembered page: follow the page the server clamped to
      if (typeof res.page === "number" && res.page !== paging.page) setPaging((p) => ({ ...p, page: res.page }));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [filter, paging, setPaging]);

  useEffect(() => {
    // wait for the remembered filter, so the list is never fetched with the defaults first
    if (ready) void load();
  }, [ready, load]);

  useEffect(() => {
    getProperties()
      .then((r) => {
        setProperties(r.items);
        setPropertyIds(r.items.map((p) => p.id));
      })
      .catch(() => undefined);
    listUsers()
      .then((r) => {
        setUsers(r.items);
        setUserIds(r.items.map((u) => u.id));
      })
      .catch(() => undefined);
  }, []);

  // a remembered property or assignee that no longer exists is dropped silently
  useEffect(() => {
    if (!ready || (!propertyIds && !userIds)) return;
    setFilterRaw((f) => {
      const clean = sanitizeOpportunityFilter(f, { propertyIds: propertyIds ?? undefined, userIds: userIds ?? undefined });
      return sameFilter(f, clean) ? f : clean;
    });
  }, [ready, propertyIds, userIds, setFilterRaw]);

  const propertyName = useMemo(() => new Map(properties.map((p) => [p.id, p.display_name])), [properties]);
  const userName = useMemo(() => new Map(users.map((u) => [u.id, u.name])), [users]);
  const userById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);

  const scan = async () => {
    // a second click before the re-render must not start a second scan
    if (scanning.current) return;
    scanning.current = true;
    setBusy("scan");
    try {
      const r = await runScan();
      await load();
      if (r.created > 0) setScanResult(r);
      else toast.info(noNewSummary(r));
      if (r.failed > 0 && r.created === 0) toast.warning(`${plural(r.failed, "property", "properties")} could not be scanned; try again later.`);
    } catch (err) {
      // never a success modal on failure; the button is usable again for a retry
      toast.error(`Scan failed: ${errorMessage(err)}`);
    } finally {
      scanning.current = false;
      setBusy(null);
    }
  };

  const onAssigned = async (r: ScanAssignmentResult) => {
    await load();
    if (r.conflicts.length === 0 && r.skipped.length === 0) {
      toast.success(assignmentSummary(r));
      setScanResult(null);
    } else {
      // the modal stays open with the conflicts listed
      toast.warning(assignmentSummary(r));
    }
  };

  const patch = async (o: Opportunity, body: Parameters<typeof updateOpportunity>[1]) => {
    setBusy(o.id);
    try {
      await updateOpportunity(o.id, body);
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const active = (data?.counts.open ?? 0) + (data?.counts.in_progress ?? 0);

  return (
    <AppShell>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Opportunities</h1>
          <p className="mt-1 text-sm text-muted">Evidence-backed SEO work from your Search Console data. Findings are measured changes or heuristics, never diagnosed causes.</p>
        </div>
        <Button ref={scanButton} variant="secondary" onClick={scan} disabled={busy === "scan" || data?.scanning}>
          <RefreshCw className={`h-4 w-4 ${busy === "scan" || data?.scanning ? "animate-spin" : ""}`} aria-hidden />
          {busy === "scan" || data?.scanning ? "Scanning…" : "Scan now"}
        </Button>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-border bg-surface p-0.5" role="group" aria-label="Status">
          {STATUS_TABS.map((t) => (
            <button key={t.value} type="button" onClick={() => setFilter((f) => ({ ...f, status: t.value }))} aria-pressed={filter.status === t.value} className={`rounded px-3 py-1 text-sm ${filter.status === t.value ? "bg-primary text-white" : "text-muted hover:text-foreground"}`}>
              {t.label}
              {data && t.value !== "all" && t.value !== "active" && <span className="ml-1 text-xs opacity-70">{data.counts[t.value as OpportunityStatus]}</span>}
              {data && t.value === "monitoring" && data.remeasure_due > 0 && <span className="ml-1 rounded bg-danger-soft px-1 text-xs font-medium text-danger">{data.remeasure_due} due</span>}
              {data && t.value === "active" && <span className="ml-1 text-xs opacity-70">{active}</span>}
            </button>
          ))}
        </div>
        <select value={filter.property_id ?? ""} onChange={(e) => setFilter((f) => ({ ...f, property_id: e.target.value ? Number(e.target.value) : undefined }))} aria-label="Property" className="rounded-md border border-border bg-surface px-2 py-1.5 text-sm outline-none focus:border-primary">
          <option value="">All properties</option>
          {properties.map((p) => (
            <option key={p.id} value={p.id}>
              {p.display_name}
            </option>
          ))}
        </select>
        <select value={filter.rule ?? ""} onChange={(e) => setFilter((f) => ({ ...f, rule: e.target.value || undefined }))} aria-label="Rule" className="rounded-md border border-border bg-surface px-2 py-1.5 text-sm outline-none focus:border-primary">
          <option value="">All rules</option>
          {Object.entries(RULE_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select value={filter.priority ?? ""} onChange={(e) => setFilter((f) => ({ ...f, priority: e.target.value || undefined }))} aria-label="Priority" className="rounded-md border border-border bg-surface px-2 py-1.5 text-sm outline-none focus:border-primary">
          <option value="">Any priority</option>
          {Object.entries(PRIORITY_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select value={filter.subject ?? ""} onChange={(e) => setFilter((f) => ({ ...f, subject: e.target.value || undefined }))} aria-label="Subject" className="rounded-md border border-border bg-surface px-2 py-1.5 text-sm outline-none focus:border-primary">
          <option value="">Any subject</option>
          {Object.entries(SUBJECT_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select value={filter.assignee_id ?? ""} onChange={(e) => setFilter((f) => ({ ...f, assignee_id: e.target.value ? Number(e.target.value) : undefined }))} aria-label="Assignee" className="rounded-md border border-border bg-surface px-2 py-1.5 text-sm outline-none focus:border-primary">
          <option value="">Anyone</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>
        {!sameFilter(filter, DEFAULT_OPPORTUNITY_FILTER) && (
          <button type="button" onClick={resetFilter} className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-sm text-muted hover:text-foreground">
            <X className="h-3.5 w-3.5" aria-hidden />
            Reset filters
          </button>
        )}
        {data && <span className="ml-auto text-xs text-muted">{data.total} item{data.total === 1 ? "" : "s"}</span>}
      </div>

      {error && <div className="mt-4"><ErrorBox message={error} /></div>}
      {!data && !error && <Spinner />}
      {data && data.items.length === 0 && (
        <div className="mt-6">
          <EmptyState title="Nothing here">
            {active === 0 && data.counts.done + data.counts.dismissed + data.counts.monitoring === 0 ? "Run a scan to evaluate the connected properties against the rules." : "No opportunity matches these filters."}
          </EmptyState>
        </div>
      )}

      {data && data.items.length > 0 && (
        <div className="mt-4 flex flex-col gap-3">
          {data.items.map((o) => (
            <Card key={o.id} className="p-4">
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className={`rounded-md px-1.5 py-0.5 font-medium ${priorityTone(o.priority)}`}>{PRIORITY_LABELS[o.priority]}</span>
                    <span className={`rounded-md px-1.5 py-0.5 font-medium ${statusTone(o.status)}`}>{STATUS_LABELS[o.status]}</span>
                    <span className="rounded-md bg-surface-muted px-1.5 py-0.5 text-muted">{RULE_LABELS[o.rule]}</span>
                    <span className="text-muted">{confidenceLabel(o.confidence)}</span>
                    <span className="text-muted">· score {o.score}</span>
                  </div>
                  <Link href={`/opportunities/${o.id}`} className="mt-1 block font-medium hover:text-primary">
                    {o.title}
                  </Link>
                  <div className="mt-0.5 text-sm text-muted">
                    <Link href={`/properties/${o.property_id}`} className="hover:text-primary">{propertyName.get(o.property_id) ?? `Property #${o.property_id}`}</Link>
                    {" · "}
                    <span title={o.key_text}>{subjectLabel(o.subject, o.key_text)}</span>
                  </div>
                  <p className="mt-2 text-sm">{o.suggested_action}</p>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                    <span>First seen {formatDate(o.first_seen_at)}</span>
                    <span>Last seen {formatDateTime(o.last_seen_at)}</span>
                    {(o.observations_count ?? 0) > 1 && <span>Detected on {o.observations_count} days</span>}
                    {o.due_date && <span className={isOverdue(o.due_date, o.status) ? "text-danger" : ""}>Due {o.due_date}{isOverdue(o.due_date, o.status) ? " · overdue" : ""}</span>}
                    {o.status === "monitoring" && o.remeasure_at && <span className={isRemeasureDue(o.remeasure_at, o.status) ? "text-danger" : ""}>Re-measure {o.remeasure_at}{isRemeasureDue(o.remeasure_at, o.status) ? " · due" : ""}</span>}
                    {o.status !== "monitoring" && o.remeasure_result && o.remeasure_result.verdict !== "insufficient_data" && <span>Re-measure: {VERDICT_LABELS[o.remeasure_result.verdict].toLowerCase()}</span>}
                    {o.assignee_id && (
                      <span className="inline-flex items-center gap-1.5">
                        <Avatar size="sm" hash={userById.get(o.assignee_id)?.avatar_hash} name={userById.get(o.assignee_id)?.name} email={userById.get(o.assignee_id)?.email} />
                        Assigned to {userName.get(o.assignee_id) ?? `user #${o.assignee_id}`}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 flex-col gap-2 text-sm">
                  <select value={o.status} disabled={busy === o.id} onChange={(e) => patch(o, { status: e.target.value as OpportunityStatus })} aria-label="Status" className="rounded-md border border-border bg-surface px-2 py-1 outline-none focus:border-primary">
                    {Object.entries(STATUS_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                  <select value={o.priority} disabled={busy === o.id} onChange={(e) => patch(o, { priority: e.target.value as OpportunityPriority })} aria-label="Priority" className="rounded-md border border-border bg-surface px-2 py-1 outline-none focus:border-primary">
                    {Object.entries(PRIORITY_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                  <select value={o.assignee_id ?? ""} disabled={busy === o.id} onChange={(e) => patch(o, { assignee_id: e.target.value ? Number(e.target.value) : null })} aria-label="Assignee" className="rounded-md border border-border bg-surface px-2 py-1 outline-none focus:border-primary">
                    <option value="">Unassigned</option>
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                  <input type="date" value={o.due_date ?? ""} disabled={busy === o.id} onChange={(e) => patch(o, { due_date: e.target.value || null })} aria-label="Due date" className="rounded-md border border-border px-2 py-1 outline-none focus:border-primary" />
                </div>
              </div>
            </Card>
          ))}
          <TablePagination
            noun="Opportunities"
            total={data.total}
            page={data.page}
            pageSize={paging.page_size}
            onPage={(page) => setPaging((p) => ({ ...p, page }))}
            onPageSize={(page_size) => setPaging({ page: 1, page_size })}
            className="rounded-md border border-border bg-surface"
          />
        </div>
      )}
      {scanResult && <ScanResultsDialog result={scanResult} users={users} propertyName={propertyName} onClose={() => setScanResult(null)} onAssigned={onAssigned} returnFocus={scanButton} />}
    </AppShell>
  );
}
