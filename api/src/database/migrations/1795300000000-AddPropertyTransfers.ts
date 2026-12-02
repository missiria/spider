import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * MISS-0204: property ownership transfer between Spider accounts. A property must be
 * explicitly unlocked before an invitation can be sent; the invitation carries a single-use
 * code whose sha256 only is stored. `active_property_id` is only set while a transfer is
 * pending, so the unique key allows one live transfer per property at the database level.
 * `property_transfer_events` is the audit trail (never contains the code).
 *
 * No foreign key to properties: MySQL refuses a cascading FK on the base column of a stored
 * generated column, and the rows are an audit record that outlives a deleted property anyway
 * (`site_url` is a snapshot). Deleting a property cancels its pending transfer.
 */
export class AddPropertyTransfers1795300000000 implements MigrationInterface {
  name = 'AddPropertyTransfers1795300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`properties\` ADD \`transfer_unlocked_at\` datetime NULL`,
    );
    await queryRunner.query(
      `CREATE TABLE \`property_transfers\` (\`id\` int NOT NULL AUTO_INCREMENT, \`property_id\` int NOT NULL, \`site_url\` varchar(255) NOT NULL, \`source_workspace_id\` int NOT NULL, \`initiated_by\` int NOT NULL, \`recipient_email\` varchar(255) NOT NULL, \`recipient_user_id\` int NULL, \`destination_workspace_id\` int NULL, \`code_hash\` char(64) NOT NULL, \`status\` enum ('pending', 'completed', 'cancelled', 'expired') NOT NULL DEFAULT 'pending', \`delivery_status\` enum ('sent', 'failed', 'skipped') NOT NULL DEFAULT 'skipped', \`delivery_error\` varchar(255) NULL, \`expires_at\` datetime NOT NULL, \`completed_at\` datetime NULL, \`cancelled_at\` datetime NULL, \`created_at\` timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), \`updated_at\` timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), \`active_property_id\` int AS (IF(\`status\` = 'pending', \`property_id\`, NULL)) STORED, UNIQUE INDEX \`UQ_property_transfers_code\` (\`code_hash\`), UNIQUE INDEX \`UQ_property_transfers_active\` (\`active_property_id\`), INDEX \`IDX_property_transfers_source\` (\`source_workspace_id\`, \`created_at\`), INDEX \`IDX_property_transfers_recipient\` (\`recipient_email\`, \`status\`), INDEX \`IDX_property_transfers_destination\` (\`destination_workspace_id\`), INDEX \`IDX_property_transfers_due\` (\`status\`, \`expires_at\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`,
    );
    await queryRunner.query(
      `CREATE TABLE \`property_transfer_events\` (\`id\` int NOT NULL AUTO_INCREMENT, \`property_id\` int NOT NULL, \`transfer_id\` int NULL, \`type\` varchar(32) NOT NULL, \`actor_user_id\` int NULL, \`meta\` text NULL, \`created_at\` timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), INDEX \`IDX_property_transfer_events_transfer\` (\`transfer_id\`, \`created_at\`), INDEX \`IDX_property_transfer_events_property\` (\`property_id\`, \`created_at\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`,
    );
    await queryRunner.query(
      `ALTER TABLE \`property_transfer_events\` ADD CONSTRAINT \`FK_property_transfer_events_transfer\` FOREIGN KEY (\`transfer_id\`) REFERENCES \`property_transfers\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`property_transfer_events\` DROP FOREIGN KEY \`FK_property_transfer_events_transfer\``,
    );
    await queryRunner.query(`DROP TABLE \`property_transfer_events\``);
    await queryRunner.query(`DROP TABLE \`property_transfers\``);
    await queryRunner.query(
      `ALTER TABLE \`properties\` DROP COLUMN \`transfer_unlocked_at\``,
    );
  }
}
