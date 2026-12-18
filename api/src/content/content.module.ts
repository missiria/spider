import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GscModule } from '../gsc/gsc.module';
import { LinkMap } from '../links/link-map.entity';
import { DimensionMetric } from '../metrics/entities/dimension-metric.entity';
import { OverviewModule } from '../overview/overview.module';
import { PropertiesModule } from '../properties/properties.module';
import { ContentController } from './content.controller';
import { ContentService } from './content.service';

@Module({
  imports: [
    PropertiesModule,
    OverviewModule,
    GscModule,
    TypeOrmModule.forFeature([LinkMap, DimensionMetric]),
  ],
  providers: [ContentService],
  controllers: [ContentController],
})
export class ContentModule {}
