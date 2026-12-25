import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

export type GoogleConnectionStatus = 'active' | 'needs_reconnect';

/** One person's Google grant inside one workspace (MISS-0090, ADR-0014). */
@Entity('google_connections')
@Unique('UQ_google_connections_member', ['workspace_id', 'user_id'])
export class GoogleConnection {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'int' })
  workspace_id: number;

  @Index('IDX_google_connections_user')
  @Column({ type: 'int' })
  user_id: number;

  @Column({
    type: 'enum',
    enum: ['active', 'needs_reconnect'],
    default: 'active',
  })
  status: GoogleConnectionStatus;

  /** encrypted (token-cipher.ts); never selected by default, null once access is lost */
  @Column({ type: 'text', nullable: true, select: false })
  refresh_token_enc: string | null;

  @Column({ type: 'datetime' })
  connected_at: Date;

  @CreateDateColumn({ type: 'timestamp' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamp' })
  updated_at: Date;
}
