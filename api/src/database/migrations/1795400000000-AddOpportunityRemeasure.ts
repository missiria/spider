import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * MISS-0207: scheduled re-measure of an opportunity. New status `monitoring` (work shipped,
 * waiting for Search Console data), the day the check runs (`remeasure_at`), its stored
 * result (`remeasure_result`) and two history event types. Additive: older builds never
 * write the new values.
 */
export class AddOpportunityRemeasure1795400000000 implements MigrationInterface {
  name = 'AddOpportunityRemeasure1795400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`opportunities\` MODIFY \`status\` enum ('open', 'in_progress', 'monitoring', 'done', 'dismissed') NOT NULL DEFAULT 'open'`,
    );
    await queryRunner.query(
      `ALTER TABLE \`opportunities\` ADD \`remeasure_at\` date NULL, ADD \`remeasure_result\` text NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX \`IDX_opportunities_remeasure\` ON \`opportunities\` (\`status\`, \`remeasure_at\`)`,
    );
    await queryRunner.query(
      `ALTER TABLE \`opportunity_events\` MODIFY \`type\` enum ('created', 'evidence_updated', 'status', 'priority', 'assignee', 'due_date', 'note', 'ai_prompt_copied', 'remeasure_scheduled', 'remeasured') NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM \`opportunity_events\` WHERE \`type\` IN ('remeasure_scheduled', 'remeasured')`,
    );
    await queryRunner.query(
      `ALTER TABLE \`opportunity_events\` MODIFY \`type\` enum ('created', 'evidence_updated', 'status', 'priority', 'assignee', 'due_date', 'note', 'ai_prompt_copied') NOT NULL`,
    );
    await queryRunner.query(
      `DROP INDEX \`IDX_opportunities_remeasure\` ON \`opportunities\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`opportunities\` DROP COLUMN \`remeasure_result\`, DROP COLUMN \`remeasure_at\``,
    );
    // an item still being monitored goes back to "in progress": the work is not proven yet
    await queryRunner.query(
      `UPDATE \`opportunities\` SET \`status\` = 'in_progress' WHERE \`status\` = 'monitoring'`,
    );
    await queryRunner.query(
      `ALTER TABLE \`opportunities\` MODIFY \`status\` enum ('open', 'in_progress', 'done', 'dismissed') NOT NULL DEFAULT 'open'`,
    );
  }
}
