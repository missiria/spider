import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export type TransferStatus = 'pending' | 'completed' | 'cancelled' | 'expired';
export type TransferDelivery = 'sent' | 'failed' | 'skipped';

/**
 * One ownership-transfer invitation for a property (MISS-0204, ADR-0010). Only the sha256 of
 * the code is stored. The generated column `active_property_id` (migration only, not mapped)
 * enforces one pending transfer per property.
 */
@Entity('property_transfers')
export class PropertyTransfer {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'int' })
  property_id: number;

  /** snapshot for the audit list: survives a later rename or deletion of the property */
  @Column({ type: 'varchar', length: 255 })
  site_url: string;

  @Column({ type: 'int' })
  source_workspace_id: number;

  @Column({ type: 'int' })
  initiated_by: number;

  @Column({ type: 'varchar', length: 255 })
  recipient_email: string;

  @Column({ type: 'int', nullable: true })
  recipient_user_id: number | null;

  @Column({ type: 'int', nullable: true })
  destination_workspace_id: number | null;

  @Column({ type: 'char', length: 64, select: false })
  code_hash: string;

  @Column({
    type: 'enum',
    enum: ['pending', 'completed', 'cancelled', 'expired'],
    default: 'pending',
  })
  status: TransferStatus;

  @Column({
    type: 'enum',
    enum: ['sent', 'failed', 'skipped'],
    default: 'skipped',
  })
  delivery_status: TransferDelivery;

  @Column({ type: 'varchar', length: 255, nullable: true })
  delivery_error: string | null;

  @Column({ type: 'datetime' })
  expires_at: Date;

  @Column({ type: 'datetime', nullable: true })
  completed_at: Date | null;

  @Column({ type: 'datetime', nullable: true })
  cancelled_at: Date | null;

  @CreateDateColumn({ type: 'timestamp', precision: 6 })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamp', precision: 6 })
  updated_at: Date;
}
