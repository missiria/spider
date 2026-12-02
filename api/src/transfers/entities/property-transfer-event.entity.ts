import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export type TransferEventType =
  | 'unlocked'
  | 'relocked'
  | 'invited'
  | 'resent'
  | 'delivery_failed'
  | 'cancelled'
  | 'expired'
  | 'accept_rejected'
  | 'completed';

/** Append-only audit trail of a transfer. Never holds the code. */
@Entity('property_transfer_events')
@Index('IDX_property_transfer_events_transfer', ['transfer_id', 'created_at'])
export class PropertyTransferEvent {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'int' })
  property_id: number;

  /** null for unlock / relock done before any invitation exists */
  @Column({ type: 'int', nullable: true })
  transfer_id: number | null;

  @Column({ type: 'varchar', length: 32 })
  type: TransferEventType;

  @Column({ type: 'int', nullable: true })
  actor_user_id: number | null;

  /** JSON object with non-secret context (reason, property id, workspaces) */
  @Column({ type: 'text', nullable: true })
  meta: string | null;

  @CreateDateColumn({ type: 'timestamp', precision: 6 })
  created_at: Date;
}
