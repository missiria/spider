import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PropertiesModule } from '../properties/properties.module';
import { OverviewModule } from '../overview/overview.module';
import { TrackedUrl } from '../indexing/entities/tracked-url.entity';
import { DimensionMetric } from '../metrics/entities/dimension-metric.entity';
import { LinkMap } from './link-map.entity';
import { LinksController } from './links.controller';
@Module({
  imports: [
    PropertiesModule,
    OverviewModule,
    TypeOrmModule.forFeature([TrackedUrl, DimensionMetric, LinkMap]),
  ],
  controllers: [LinksController],
})
export class LinksModule {}
