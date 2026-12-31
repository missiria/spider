import { MigrationInterface, QueryRunner } from 'typeorm';
import { MergeRow, planMerges } from '../../opportunities/dedupe-backfill';

/** Days without detection after which a returning finding is a new episode (same default as the rule setting). */
const EPISODE_GAP_DAYS = 7;

const EVENT_TYPES_BEFORE =
  "'created', 'evidence_updated', 'status', 'priority', 'assignee', 'due_date', 'note', 'ai_prompt_copied', 'remeasure_scheduled', 'remeasured'";

/**
 * MITP-2015: one opportunity per issue, with its scan history.
 *
 * - `opportunity_observations`: what each scan measured, one row per opportunity per day.
 * - `opportunity_merges`: audit mapping old id → canonical id for merged duplicates, with a
 *   full snapshot of the absorbed row.
 * - Backfill: observations rebuilt from the `created` / `evidence_updated` events (score and
 *   title per day; metrics were never stored, only the latest scan has them), then the
 *   opportunities that are one page under several "#section" addresses are merged into one
 *   record each. Events, notes and observations move to the canonical record.
 */
export class AddOpportunityObservations1798700000000 implements MigrationInterface {
  name = 'AddOpportunityObservations1798700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE \`opportunity_observations\` (\`id\` int NOT NULL AUTO_INCREMENT, \`opportunity_id\` int NOT NULL, \`scan_id\` varchar(36) NULL, \`observed_on\` date NOT NULL, \`period_start\` date NULL, \`period_end\` date NULL, \`score\` int UNSIGNED NOT NULL DEFAULT '0', \`confidence\` enum ('low', 'medium', 'high') NOT NULL DEFAULT 'medium', \`title\` varchar(255) NOT NULL, \`metrics\` text NULL, \`episode\` int UNSIGNED NOT NULL DEFAULT '1', \`created_at\` timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), \`updated_at\` timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), INDEX \`IDX_opportunity_observations_opp\` (\`opportunity_id\`, \`episode\`), UNIQUE INDEX \`UQ_opportunity_observations_day\` (\`opportunity_id\`, \`observed_on\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`,
    );
    await queryRunner.query(
      `ALTER TABLE \`opportunity_observations\` ADD CONSTRAINT \`FK_opportunity_observations_opp\` FOREIGN KEY (\`opportunity_id\`) REFERENCES \`opportunities\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    // IF NOT EXISTS: down() keeps this table (it holds the snapshots), so a re-run finds it
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS \`opportunity_merges\` (\`old_id\` int NOT NULL, \`canonical_id\` int NOT NULL, \`workspace_id\` int NOT NULL, \`old_key_text\` varchar(2048) NOT NULL, \`old_status\` varchar(20) NOT NULL, \`snapshot\` mediumtext NOT NULL, \`merged_at\` timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), INDEX \`IDX_opportunity_merges_canonical\` (\`canonical_id\`), PRIMARY KEY (\`old_id\`)) ENGINE=InnoDB`,
    );
    await queryRunner.query(
      `ALTER TABLE \`opportunity_events\` MODIFY \`type\` enum (${EVENT_TYPES_BEFORE}, 'merged', 'episode_started') NOT NULL`,
    );

    // ---- history: one observation per opportunity per day, from its scan events ----
    await queryRunner.query(
      `INSERT INTO \`opportunity_observations\` (\`opportunity_id\`, \`scan_id\`, \`observed_on\`, \`score\`, \`confidence\`, \`title\`, \`metrics\`, \`episode\`)
       SELECT e.\`opportunity_id\`,
              IF(JSON_VALID(e.\`payload\`), LEFT(JSON_UNQUOTE(JSON_EXTRACT(e.\`payload\`, '$.scan_id')), 36), NULL),
              DATE(e.\`created_at\`),
              LEAST(100, GREATEST(0, COALESCE(IF(JSON_VALID(e.\`payload\`), CAST(JSON_EXTRACT(e.\`payload\`, '$.score') AS SIGNED), NULL), o.\`score\`))),
              o.\`confidence\`,
              LEFT(COALESCE(IF(JSON_VALID(e.\`payload\`), JSON_UNQUOTE(JSON_EXTRACT(e.\`payload\`, '$.title')), NULL), o.\`title\`), 255),
              NULL,
              1
       FROM \`opportunity_events\` e
       JOIN (SELECT MAX(\`id\`) AS \`id\` FROM \`opportunity_events\` WHERE \`type\` IN ('created', 'evidence_updated') GROUP BY \`opportunity_id\`, DATE(\`created_at\`)) last_of_day ON last_of_day.\`id\` = e.\`id\`
       JOIN \`opportunities\` o ON o.\`id\` = e.\`opportunity_id\``,
    );
    // an opportunity without any scan event still gets its last detection
    await queryRunner.query(
      `INSERT INTO \`opportunity_observations\` (\`opportunity_id\`, \`observed_on\`, \`score\`, \`confidence\`, \`title\`, \`episode\`)
       SELECT o.\`id\`, DATE(o.\`last_seen_at\`), o.\`score\`, o.\`confidence\`, o.\`title\`, 1
       FROM \`opportunities\` o
       LEFT JOIN \`opportunity_observations\` ob ON ob.\`opportunity_id\` = o.\`id\`
       WHERE ob.\`id\` IS NULL`,
    );
    // only the latest scan's metrics exist (on the opportunity row): attach them to the latest observation
    await queryRunner.query(
      `UPDATE \`opportunity_observations\` ob
       JOIN (SELECT \`opportunity_id\`, MAX(\`observed_on\`) AS \`d\` FROM \`opportunity_observations\` GROUP BY \`opportunity_id\`) latest
         ON latest.\`opportunity_id\` = ob.\`opportunity_id\` AND latest.\`d\` = ob.\`observed_on\`
       JOIN \`opportunities\` o ON o.\`id\` = ob.\`opportunity_id\`
       SET ob.\`metrics\` = o.\`evidence\`,
           ob.\`period_start\` = IF(JSON_VALID(o.\`evidence\`) AND JSON_UNQUOTE(JSON_EXTRACT(o.\`evidence\`, '$.period.start')) REGEXP '^[0-9]{4}-[0-9]{2}-[0-9]{2}$', JSON_UNQUOTE(JSON_EXTRACT(o.\`evidence\`, '$.period.start')), NULL),
           ob.\`period_end\` = IF(JSON_VALID(o.\`evidence\`) AND JSON_UNQUOTE(JSON_EXTRACT(o.\`evidence\`, '$.period.end')) REGEXP '^[0-9]{4}-[0-9]{2}-[0-9]{2}$', JSON_UNQUOTE(JSON_EXTRACT(o.\`evidence\`, '$.period.end')), NULL)`,
    );

    // ---- merge the opportunities that are one page under several "#section" addresses ----
    const candidates = (await queryRunner.query(
      `SELECT o.* FROM \`opportunities\` o
       JOIN (SELECT DISTINCT \`workspace_id\`, \`property_id\`, \`rule\`, SUBSTRING_INDEX(\`key_text\`, '#', 1) AS \`base\`
             FROM \`opportunities\` WHERE \`subject\` = 'page' AND \`key_text\` LIKE '%#%') g
         ON g.\`workspace_id\` = o.\`workspace_id\` AND g.\`property_id\` = o.\`property_id\` AND g.\`rule\` = o.\`rule\`
        AND g.\`base\` = SUBSTRING_INDEX(o.\`key_text\`, '#', 1)
       WHERE o.\`subject\` = 'page'
       ORDER BY o.\`id\``,
    )) as Record<string, unknown>[];
    const byId = new Map(candidates.map((r) => [Number(r.id), r]));
    const day = (v: unknown): string | null =>
      v === null || v === undefined
        ? null
        : v instanceof Date
          ? v.toISOString().slice(0, 10)
          : String(v).slice(0, 10);
    const rows: MergeRow[] = candidates.map((r) => ({
      id: Number(r.id),
      workspace_id: Number(r.workspace_id),
      property_id: Number(r.property_id),
      rule: r.rule as MergeRow['rule'],
      key_text: String(r.key_text),
      status: r.status as MergeRow['status'],
      assignee_id: r.assignee_id === null ? null : Number(r.assignee_id),
      due_date: day(r.due_date),
      first_seen_at: new Date(r.first_seen_at as string),
      last_seen_at: new Date(r.last_seen_at as string),
    }));

    for (const plan of planMerges(rows)) {
      for (const old of plan.absorbed) {
        await queryRunner.query(
          `INSERT INTO \`opportunity_merges\` (\`old_id\`, \`canonical_id\`, \`workspace_id\`, \`old_key_text\`, \`old_status\`, \`snapshot\`) VALUES (?, ?, ?, ?, ?, ?)`,
          [
            old.id,
            plan.canonical_id,
            old.workspace_id,
            old.key_text,
            old.status,
            JSON.stringify(byId.get(old.id)),
          ],
        );
        // notes, status changes and every other event follow the canonical record
        await queryRunner.query(
          `UPDATE \`opportunity_events\` SET \`opportunity_id\` = ? WHERE \`opportunity_id\` = ?`,
          [plan.canonical_id, old.id],
        );
        // observations too; where both were seen the same day the canonical record's row is kept
        // (the absorbed row's last evidence stays in the snapshot)
        await queryRunner.query(
          `UPDATE IGNORE \`opportunity_observations\` SET \`opportunity_id\` = ? WHERE \`opportunity_id\` = ?`,
          [plan.canonical_id, old.id],
        );
        await queryRunner.query(
          `INSERT INTO \`opportunity_events\` (\`opportunity_id\`, \`user_id\`, \`type\`, \`payload\`) VALUES (?, NULL, 'merged', ?)`,
          [
            plan.canonical_id,
            JSON.stringify({
              old_id: old.id,
              old_key_text: old.key_text,
              old_status: old.status,
              first_seen_at: old.first_seen_at.toISOString(),
              last_seen_at: old.last_seen_at.toISOString(),
              reason: 'same page under a "#section" address',
            }),
          ],
        );
        // leftovers (same-day observations) go with the row
        await queryRunner.query(
          `DELETE FROM \`opportunities\` WHERE \`id\` = ?`,
          [old.id],
        );
      }
      await queryRunner.query(
        `UPDATE \`opportunities\` SET \`key_text\` = ?, \`fingerprint\` = ?, \`first_seen_at\` = ?, \`last_seen_at\` = ?, \`assignee_id\` = ?, \`due_date\` = ?, \`updated_at\` = \`updated_at\` WHERE \`id\` = ?`,
        [
          plan.key_text,
          plan.fingerprint,
          plan.first_seen_at,
          plan.last_seen_at,
          plan.assignee_id,
          plan.due_date,
          plan.canonical_id,
        ],
      );
    }

    // ---- episodes: a gap of more than EPISODE_GAP_DAYS days between detections starts a new one ----
    await queryRunner.query(
      `UPDATE \`opportunity_observations\` ob
       JOIN (
         SELECT \`id\`, 1 + SUM(\`is_new\`) OVER (PARTITION BY \`opportunity_id\` ORDER BY \`observed_on\`) AS \`ep\`
         FROM (
           SELECT \`id\`, \`opportunity_id\`, \`observed_on\`,
                  CASE WHEN DATEDIFF(\`observed_on\`, LAG(\`observed_on\`) OVER (PARTITION BY \`opportunity_id\` ORDER BY \`observed_on\`)) > ${EPISODE_GAP_DAYS} THEN 1 ELSE 0 END AS \`is_new\`
           FROM \`opportunity_observations\`
         ) gaps
       ) numbered ON numbered.\`id\` = ob.\`id\`
       SET ob.\`episode\` = numbered.\`ep\`, ob.\`updated_at\` = ob.\`updated_at\``,
    );
  }

  /**
   * Schema only. Merged duplicates are not split again: `opportunity_merges` is kept (it
   * holds the snapshot of every absorbed row) so nothing is lost by a revert.
   */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM \`opportunity_events\` WHERE \`type\` IN ('merged', 'episode_started')`,
    );
    await queryRunner.query(
      `ALTER TABLE \`opportunity_events\` MODIFY \`type\` enum (${EVENT_TYPES_BEFORE}) NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`opportunity_observations\` DROP FOREIGN KEY \`FK_opportunity_observations_opp\``,
    );
    await queryRunner.query(`DROP TABLE \`opportunity_observations\``);
  }
}
