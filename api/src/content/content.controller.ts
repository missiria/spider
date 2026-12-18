import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import type { KeyFilters } from '../overview/overview.service';
import { PropertiesService } from '../properties/properties.service';
import { ContentService, parseLimit, parseMode } from './content.service';

/** Content performance widget (MISS-0220): top / gaining / losing / opportunity pages. */
@Controller('properties/:id/content')
export class ContentController {
  constructor(
    private readonly properties: PropertiesService,
    private readonly content: ContentService,
  ) {}

  @Get()
  async list(
    @Param('id', ParseIntPipe) id: number,
    @Query('start') start?: string,
    @Query('end') end?: string,
    @Query('days') days?: string,
    @Query('mode') mode?: string,
    @Query('limit') limit?: string,
    @Query('include_query') includeQuery?: string,
    @Query('exclude_query') excludeQuery?: string,
    @Query('include_page') includePage?: string,
    @Query('exclude_page') excludePage?: string,
    @Query('country') country?: string,
    @Query('device') device?: string,
  ) {
    const filters: KeyFilters = {
      include_query: includeQuery,
      exclude_query: excludeQuery,
      include_page: includePage,
      exclude_page: excludePage,
      country,
      device,
    };
    const parsedMode = parseMode(mode);
    const parsedLimit = parseLimit(limit);
    const property = await this.properties.get(id);
    return this.content.content(
      property,
      { start, end, days: days ? Number(days) : undefined },
      filters,
      parsedMode,
      parsedLimit,
    );
  }

  @Get('queries')
  async queries(
    @Param('id', ParseIntPipe) id: number,
    @Query('url') url?: string,
    @Query('start') start?: string,
    @Query('end') end?: string,
    @Query('days') days?: string,
  ) {
    const property = await this.properties.get(id);
    return this.content.queries(property, url, {
      start,
      end,
      days: days ? Number(days) : undefined,
    });
  }
}
