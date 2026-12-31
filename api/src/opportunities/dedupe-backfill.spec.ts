import { MergeRow, planMerges } from './dedupe-backfill';
import { fingerprint } from './rules.engine';

const EPG = 'https://www.iptv-shark.com/iptv-epg-le-guide-complet/';

function row(id: number, over: Partial<MergeRow> = {}): MergeRow {
  return {
    id,
    workspace_id: 1,
    property_id: 17,
    rule: 'impressions_drop',
    key_text: `${EPG}#section-${id}`,
    status: 'open',
    assignee_id: null,
    due_date: null,
    first_seen_at: new Date('2026-10-24T07:30:00Z'),
    last_seen_at: new Date('2026-11-30T07:30:00Z'),
    ...over,
  };
}

describe('merge plan for duplicate opportunities (MITP-2015)', () => {
  it('merges the section cards of one page into the card of the page itself', () => {
    const plans = planMerges([
      row(177),
      row(185, { first_seen_at: new Date('2026-10-25T07:30:00Z') }),
      row(186, { status: 'done', assignee_id: 4 }),
      row(657, {
        key_text: EPG,
        first_seen_at: new Date('2026-12-08T07:30:00Z'),
        last_seen_at: new Date('2026-12-31T15:45:00Z'),
      }),
    ]);
    expect(plans).toHaveLength(1);
    const p = plans[0];
    expect(p.canonical_id).toBe(657);
    expect(p.key_text).toBe(EPG);
    expect(p.fingerprint).toBe(
      fingerprint(17, {
        rule: 'impressions_drop',
        subject: 'page',
        key_text: EPG,
      }),
    );
    expect(p.absorbed.map((r) => r.id).sort()).toEqual([177, 185, 186]);
    expect(p.first_seen_at.toISOString()).toBe('2026-10-24T07:30:00.000Z');
    expect(p.last_seen_at.toISOString()).toBe('2026-12-31T15:45:00.000Z');
    // the canonical card had no assignee: the absorbed card's one is kept, not lost
    expect(p.assignee_id).toBe(4);
  });

  it('keeps the manual triage of the canonical card', () => {
    const [p] = planMerges([
      row(1, { key_text: EPG, assignee_id: 9, due_date: '2027-01-15' }),
      row(2, { assignee_id: 4, due_date: '2027-02-01' }),
    ]);
    expect(p.assignee_id).toBe(9);
    expect(p.due_date).toBe('2027-01-15');
  });

  it('without a card for the page itself, the one being worked on stays', () => {
    const [p] = planMerges([
      row(80),
      row(82, { status: 'done' }),
      row(83, { status: 'in_progress', assignee_id: 3 }),
      row(84, { last_seen_at: new Date('2026-12-05T07:30:00Z') }),
    ]);
    expect(p.canonical_id).toBe(83);
    expect(p.key_text).toBe(EPG);
    // most recently seen first: its observations win a same-day tie
    expect(p.absorbed.map((r) => r.id)).toEqual([84, 80, 82]);
  });

  it('all untouched: the most recently seen stays, lowest id on a tie', () => {
    expect(planMerges([row(5), row(3), row(4)])[0].canonical_id).toBe(3);
    expect(
      planMerges([
        row(5, { last_seen_at: new Date('2026-12-06T00:00:00Z') }),
        row(3),
      ])[0].canonical_id,
    ).toBe(5);
  });

  it('a lone section card is only rewritten to the page address', () => {
    const [p] = planMerges([row(7)]);
    expect(p.canonical_id).toBe(7);
    expect(p.absorbed).toEqual([]);
    expect(p.key_text).toBe(EPG);
  });

  it('never merges across rules, properties or workspaces, nor pages without a section address', () => {
    const plans = planMerges([
      row(1),
      row(2, { rule: 'low_ctr' }),
      row(3, { property_id: 18 }),
      row(4, { workspace_id: 2 }),
      row(5, { key_text: 'https://www.iptv-shark.com/other/' }),
    ]);
    expect(plans.map((p) => [p.canonical_id, p.absorbed.length])).toEqual([
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 0],
    ]);
  });
});
