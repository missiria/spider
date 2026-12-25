import { MigrationInterface, QueryRunner } from 'typeorm';

/** MITP-1070 / MITP-1071: read-only previews of a client account, and the admin action log. */
export class AddClientSupport1795600000000 implements MigrationInterface {
  name = 'AddClientSupport1795600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`user_sessions\` ADD \`impersonator_id\` int NULL`,
    );
    await queryRunner.query(
      `CREATE TABLE \`admin_actions\` (\`id\` int NOT NULL AUTO_INCREMENT, \`actor_id\` int NOT NULL, \`target_id\` int NOT NULL, \`action\` enum ('preview', 'set_password') NOT NULL, \`ip\` varchar(64) NULL, \`created_at\` timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), INDEX \`IDX_admin_actions_target\` (\`target_id\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE \`admin_actions\``);
    await queryRunner.query(
      `ALTER TABLE \`user_sessions\` DROP COLUMN \`impersonator_id\``,
    );
  }
}
