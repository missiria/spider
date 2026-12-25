import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/** A sign-in on its way to Google and back: single use, ten minutes, bound to one user. */
@Entity('google_oauth_states')
export class GoogleOAuthState {
  /** sha256 of the state value; the value itself is only in the redirect */
  @PrimaryColumn({ type: 'char', length: 64 })
  state_hash: string;

  @Column({ type: 'int' })
  workspace_id: number;

  @Column({ type: 'int' })
  user_id: number;

  /** PKCE verifier, encrypted */
  @Column({ type: 'text' })
  verifier_enc: string;

  @Index('IDX_google_oauth_states_expires')
  @Column({ type: 'datetime' })
  expires_at: Date;
}
