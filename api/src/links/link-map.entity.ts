import { Column, Entity, PrimaryColumn, JoinColumn, ManyToOne } from 'typeorm';
import { Property } from '../properties/entities/property.entity';
import type { Snapshot } from './crawl';

export type Funnel = {
  name: string;
  entries: string[];
  steps: string[];
  goal: string;
  event: string;
};
export type Visit = { date: string; events: { url: string; event: string }[] };

// Replace whole snapshots atomically so a running crawl cannot expose a partial graph.
@Entity('link_maps')
export class LinkMap {
  @PrimaryColumn({ type: 'int' }) property_id: number;
  @PrimaryColumn({ type: 'int' }) workspace_id: number;
  @ManyToOne(() => Property, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'property_id' })
  property: Property;
  @Column({ type: 'json', nullable: true }) funnels: Funnel[];
  @Column({ type: 'json', nullable: true }) snapshot: Snapshot;
  @Column({ type: 'json', nullable: true }) visits: Visit[];
}
