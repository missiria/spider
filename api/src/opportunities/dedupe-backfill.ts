/**
 * Merge plan for opportunities that are one page under several "#section" addresses
 * (MITP-2015). Pure: the migration feeds it rows and applies what comes back.
 */
import { stripFragment } from './identity';
import { fingerprint } from './rules.engine';
import {
  OpportunityRule,
  OpportunityStatus,
} from './entities/opportunity.entity';

export interface MergeRow {
  id: number;
  workspace_id: number;
  property_id: number;
  rule: OpportunityRule;
  key_text: string;
  status: OpportunityStatus;
  assignee_id: number | null;
  due_date: string | null;
  first_seen_at: Date;
  last_seen_at: Date;
}

export interface MergePlan {
  canonical_id: number;
  /** page address without fragment, and its fingerprint */
  key_text: string;
  fingerprint: string;
  first_seen_at: Date;
  last_seen_at: Date;
  assignee_id: number | null;
  due_date: string | null;
  /** rows absorbed into the canonical one, most recently seen first */
  absorbed: MergeRow[];
}

/** Lower is better: which row of a group keeps living. */
function rank(r: MergeRow): number {
  if (!r.key_text.includes('#')) return 0; // already the page itself
  if (r.status === 'in_progress' || r.status === 'monitoring') return 1; // work under way
  if (r.status === 'open') return r.assignee_id || r.due_date ? 2 : 3;
  return r.status === 'done' ? 4 : 5;
}

/**
 * Group page opportunities by (workspace, property, rule, address without fragment) and plan
 * one canonical record per group. Groups without any "#" address are left out. A lone
 * "#" row still gets a plan (no absorbed row): its key is rewritten to the page address.
 */
export function planMerges(rows: MergeRow[]): MergePlan[] {
  const groups = new Map<string, MergeRow[]>();
  for (const r of rows) {
    const k = `${r.workspace_id}|${r.property_id}|${r.rule}|${stripFragment(r.key_text)}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const plans: MergePlan[] = [];
  for (const group of groups.values()) {
    if (!group.some((r) => r.key_text.includes('#'))) continue;
    const sorted = [...group].sort(
      (a, b) =>
        rank(a) - rank(b) ||
        b.last_seen_at.getTime() - a.last_seen_at.getTime() ||
        a.id - b.id,
    );
    const canonical = sorted[0];
    const absorbed = sorted
      .slice(1)
      .sort(
        (a, b) =>
          b.last_seen_at.getTime() - a.last_seen_at.getTime() || a.id - b.id,
      );
    const key = stripFragment(canonical.key_text);
    const donor = (pick: (r: MergeRow) => unknown) =>
      absorbed.find((r) => pick(r) !== null && pick(r) !== undefined);
    plans.push({
      canonical_id: canonical.id,
      key_text: key,
      fingerprint: fingerprint(canonical.property_id, {
        rule: canonical.rule,
        subject: 'page',
        key_text: key,
      }),
      first_seen_at: new Date(
        Math.min(...group.map((r) => r.first_seen_at.getTime())),
      ),
      last_seen_at: new Date(
        Math.max(...group.map((r) => r.last_seen_at.getTime())),
      ),
      // manual triage of the canonical row wins; an absorbed row only fills a blank
      assignee_id:
        canonical.assignee_id ??
        donor((r) => r.assignee_id)?.assignee_id ??
        null,
      due_date:
        canonical.due_date ?? donor((r) => r.due_date)?.due_date ?? null,
      absorbed,
    });
  }
  return plans.sort((a, b) => a.canonical_id - b.canonical_id);
}
