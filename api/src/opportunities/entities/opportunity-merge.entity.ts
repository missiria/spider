import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
} from 'typeorm';

/**
 * Audit mapping of a duplicate opportunity absorbed into its canonical record (MITP-2015).
 * Old ids keep resolving: the API follows old_id → canonical_id. The full old row is kept
 * in `snapshot`, nothing is discarded.
 */
@Entity('opportunity_merges')
@Index('IDX_opportunity_merges_canonical', ['canonical_id'])
export class OpportunityMerge {
  @PrimaryColumn({ type: 'int' })
  old_id: number;

  @Column({ type: 'int' })
  canonical_id: number;

  @Column({ type: 'int' })
  workspace_id: number;

  @Column({ type: 'varchar', length: 2048 })
  old_key_text: string;

  @Column({ type: 'varchar', length: 20 })
  old_status: string;

  /** JSON of the whole absorbed row as it was */
  @Column({ type: 'mediumtext' })
  snapshot: string;

  @CreateDateColumn({ type: 'timestamp' })
  merged_at: Date;
}
