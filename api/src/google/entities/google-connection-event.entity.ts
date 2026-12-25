import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export type GoogleConnectionEventType =
  | 'connected'
  | 'reconnected'
  | 'access_lost'
  | 'disconnected'
  | 'property_added';

/** Audit trail; outlives the connection, never holds a token. */
@Entity('google_connection_events')
@Index('IDX_google_connection_events_workspace', ['workspace_id', 'created_at'])
export class GoogleConnectionEvent {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'int' })
  workspace_id: number;

  /** whose Google connection this is about */
  @Column({ type: 'int' })
  user_id: number;

  /** who did it; null when Spider noticed it by itself */
  @Column({ type: 'int', nullable: true })
  actor_user_id: number | null;

  @Column({ type: 'varchar', length: 32 })
  type: GoogleConnectionEventType;

  @Column({ type: 'varchar', length: 255, nullable: true })
  detail: string | null;

  @CreateDateColumn({ type: 'timestamp' })
  created_at: Date;
}
