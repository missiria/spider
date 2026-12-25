import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export type AdminActionKind = 'preview' | 'set_password';

/**
 * Append-only log of what super admins did on client accounts (MITP-1070, MITP-1071).
 * No foreign keys on purpose: the trace outlives the accounts it names.
 */
@Entity('admin_actions')
export class AdminAction {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'int' })
  actor_id: number;

  @Index('IDX_admin_actions_target')
  @Column({ type: 'int' })
  target_id: number;

  @Column({ type: 'enum', enum: ['preview', 'set_password'] })
  action: AdminActionKind;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ip: string | null;

  @CreateDateColumn({ type: 'timestamp' })
  created_at: Date;
}
