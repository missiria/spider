import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddLinkMaps1795500000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`CREATE TABLE link_maps (
 property_id INT NOT NULL, workspace_id INT NOT NULL,
 funnels JSON NULL, snapshot JSON NULL, visits JSON NULL,
 PRIMARY KEY(property_id,workspace_id),
 CONSTRAINT FK_link_property FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE
 ) ENGINE=InnoDB`);
  }
  async down(q: QueryRunner) {
    await q.query('DROP TABLE link_maps');
  }
}
