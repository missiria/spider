import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { Opportunity, OpportunityConfidence } from './opportunity.entity';

/**
 * What one scan measured for an opportunity on one day (MITP-2015). One row per opportunity
 * per day: a second scan the same day updates it, a later day adds one. Triage fields live
 * on the opportunity and are never touched from here.
 */
@Entity('opportunity_observations')
@Unique('UQ_opportunity_observations_day', ['opportunity_id', 'observed_on'])
@Index('IDX_opportunity_observations_opp', ['opportunity_id', 'episode'])
export class OpportunityObservation {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'int' })
  opportunity_id: number;

  @ManyToOne(() => Opportunity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'opportunity_id' })
  opportunity: Opportunity;

  /** run that wrote it; null for the daily cron before MITP-2015 and for backfilled rows */
  @Column({ type: 'varchar', length: 36, nullable: true })
  scan_id: string | null;

  @Column({ type: 'date' })
  observed_on: string;

  /** compared window (current period); null when the rule has none (page indexing) */
  @Column({ type: 'date', nullable: true })
  period_start: string | null;

  @Column({ type: 'date', nullable: true })
  period_end: string | null;

  @Column({ type: 'int', unsigned: true, default: 0 })
  score: number;

  @Column({ type: 'enum', enum: ['low', 'medium', 'high'], default: 'medium' })
  confidence: OpportunityConfidence;

  @Column({ type: 'varchar', length: 255 })
  title: string;

  /** JSON evidence of that scan (metrics, thresholds); null for rows rebuilt from old events, which never stored it */
  @Column({ type: 'text', nullable: true })
  metrics: string | null;

  /** 1-based; grows when the finding comes back after a gap or a completed item is reopened */
  @Column({ type: 'int', unsigned: true, default: 1 })
  episode: number;

  @CreateDateColumn({ type: 'timestamp' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamp' })
  updated_at: Date;
}
