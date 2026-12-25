import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * MISS-0090 / ADR-0014: Google sign-in for Search Console. `properties.google_connection_id`
 * names the grant that reads the property; NULL (every existing row) = the service account.
 * Deleting a user or a workspace deletes the grant; its properties fall back to NULL.
 */
export class AddGoogleConnections1795700000000 implements MigrationInterface {
  name = 'AddGoogleConnections1795700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE \`google_connections\` (\`id\` int NOT NULL AUTO_INCREMENT, \`workspace_id\` int NOT NULL, \`user_id\` int NOT NULL, \`status\` enum ('active', 'needs_reconnect') NOT NULL DEFAULT 'active', \`refresh_token_enc\` text NULL, \`connected_at\` datetime NOT NULL, \`created_at\` timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), \`updated_at\` timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), INDEX \`IDX_google_connections_user\` (\`user_id\`), UNIQUE INDEX \`UQ_google_connections_member\` (\`workspace_id\`, \`user_id\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`,
    );
    await queryRunner.query(
      `CREATE TABLE \`google_oauth_states\` (\`state_hash\` char(64) NOT NULL, \`workspace_id\` int NOT NULL, \`user_id\` int NOT NULL, \`verifier_enc\` text NOT NULL, \`expires_at\` datetime NOT NULL, INDEX \`IDX_google_oauth_states_expires\` (\`expires_at\`), PRIMARY KEY (\`state_hash\`)) ENGINE=InnoDB`,
    );
    await queryRunner.query(
      `CREATE TABLE \`google_connection_events\` (\`id\` int NOT NULL AUTO_INCREMENT, \`workspace_id\` int NOT NULL, \`user_id\` int NOT NULL, \`actor_user_id\` int NULL, \`type\` varchar(32) NOT NULL, \`detail\` varchar(255) NULL, \`created_at\` timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), INDEX \`IDX_google_connection_events_workspace\` (\`workspace_id\`, \`created_at\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`,
    );
    await queryRunner.query(
      `ALTER TABLE \`google_connections\` ADD CONSTRAINT \`FK_google_connections_workspace\` FOREIGN KEY (\`workspace_id\`) REFERENCES \`workspaces\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE \`google_connections\` ADD CONSTRAINT \`FK_google_connections_user\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE \`properties\` ADD \`google_connection_id\` int NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`properties\` ADD CONSTRAINT \`FK_properties_google_connection\` FOREIGN KEY (\`google_connection_id\`) REFERENCES \`google_connections\`(\`id\`) ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`properties\` DROP FOREIGN KEY \`FK_properties_google_connection\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`properties\` DROP COLUMN \`google_connection_id\``,
    );
    await queryRunner.query(`DROP TABLE \`google_connection_events\``);
    await queryRunner.query(`DROP TABLE \`google_oauth_states\``);
    await queryRunner.query(`DROP TABLE \`google_connections\``);
  }
}
