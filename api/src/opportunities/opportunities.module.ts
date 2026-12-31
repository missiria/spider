import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GscModule } from '../gsc/gsc.module';
import { IndexingModule } from '../indexing/indexing.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { DailyMetric } from '../metrics/entities/daily-metric.entity';
import { DimensionMetric } from '../metrics/entities/dimension-metric.entity';
import { PropertiesModule } from '../properties/properties.module';
import { User } from '../users/entities/user.entity';
import { WorkspaceMember } from '../workspaces/entities/workspace-member.entity';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { OpportunityDigestDelivery } from './entities/opportunity-digest-delivery.entity';
import { OpportunityEvent } from './entities/opportunity-event.entity';
import { OpportunityMerge } from './entities/opportunity-merge.entity';
import { OpportunityObservation } from './entities/opportunity-observation.entity';
import { OpportunityRulesConfig } from './entities/opportunity-rules.entity';
import { Opportunity } from './entities/opportunity.entity';
import { OpportunitiesController } from './opportunities.controller';
import { OpportunitiesScheduler } from './opportunities.scheduler';
import { OpportunitiesService } from './opportunities.service';
import { OpportunityDigestService } from './opportunity-digest.service';
import { DoneNotificationService } from './done-notification.service';
import { RemeasureService } from './remeasure.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Opportunity,
      OpportunityEvent,
      OpportunityObservation,
      OpportunityMerge,
      OpportunityRulesConfig,
      DailyMetric,
      DimensionMetric,
      OpportunityDigestDelivery,
      WorkspaceMember,
      User,
    ]),
    PropertiesModule,
    WorkspacesModule,
    GscModule,
    IndexingModule,
    IntegrationsModule,
  ],
  providers: [
    OpportunitiesService,
    OpportunitiesScheduler,
    OpportunityDigestService,
    DoneNotificationService,
    RemeasureService,
  ],
  controllers: [OpportunitiesController],
  exports: [OpportunitiesService, OpportunityDigestService],
})
export class OpportunitiesModule {}
