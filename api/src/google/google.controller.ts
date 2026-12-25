import {
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Logger,
  Post,
  Req,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { AuthUser } from '../auth/jwt.strategy';
import { GscService, GscSite } from '../gsc/gsc.service';
import { Property } from '../properties/entities/property.entity';
import { PropertiesService } from '../properties/properties.service';
import { SyncService } from '../sync/sync.service';
import { GoogleConnection } from './entities/google-connection.entity';
import {
  ConnectionOwner,
  GoogleConnectionsService,
  GoogleReconnectError,
} from './google-connections.service';

class GoogleCallbackDto {
  @IsString()
  @MaxLength(200)
  state: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  code?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  error?: string;
}

class AddGooglePropertiesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(255, { each: true })
  siteUrls: string[];
}

type AuthedRequest = { user: AuthUser };

const ownerOf = (req: AuthedRequest): ConnectionOwner => ({
  userId: req.user.userId,
  workspaceId: req.user.workspaceId,
});

/**
 * The signed-in person's own Google connection (MISS-0090). Nobody, admins included, reads or
 * uses another member's Google account through these endpoints.
 */
@Controller('google')
export class GoogleController {
  private readonly logger = new Logger(GoogleController.name);

  constructor(
    private readonly connections: GoogleConnectionsService,
    private readonly gsc: GscService,
    private readonly properties: PropertiesService,
    private readonly sync: SyncService,
  ) {}

  @Get('connection')
  async connection(@Req() req: AuthedRequest) {
    const row = await this.connections.find(ownerOf(req));
    const used = row
      ? (await this.properties.list()).filter(
          (p) => p.google_connection_id === row.id,
        ).length
      : 0;
    return {
      configured: this.connections.isConfigured(),
      connection: row && {
        status: row.status,
        connected_at: row.connected_at,
        properties: used,
      },
    };
  }

  @Post('connect')
  @HttpCode(200)
  async connect(@Req() req: AuthedRequest) {
    return { url: await this.connections.start(ownerOf(req)) };
  }

  @Post('callback')
  @HttpCode(200)
  async callback(@Req() req: AuthedRequest, @Body() body: GoogleCallbackDto) {
    const row = await this.connections.finish(
      ownerOf(req),
      body.state,
      body.code,
      body.error,
    );
    const mine = (await this.properties.list()).filter(
      (p) => p.google_connection_id === row.id,
    );
    void this.resume(mine);
    return { connected: true };
  }

  /** Verified properties of the person's own Google account, with what Spider already has. */
  @Get('properties')
  async list(@Req() req: AuthedRequest) {
    const { sites } = await this.ownSites(req);
    const known = new Map(
      (await this.properties.list()).map((p) => [p.site_url, p]),
    );
    return {
      items: sites.map((s) => {
        const p = known.get(s.siteUrl);
        return {
          site_url: s.siteUrl,
          permission: s.permissionLevel,
          property: p ? { id: p.id, status: p.status } : null,
        };
      }),
    };
  }

  @Post('properties')
  @HttpCode(200)
  async add(@Req() req: AuthedRequest, @Body() body: AddGooglePropertiesDto) {
    const { row, sites } = await this.ownSites(req);
    const visible = new Set(sites.map((s) => s.siteUrl));
    const added: Property[] = [];
    const skipped: { site_url: string; reason: string }[] = [];
    for (const siteUrl of new Set(body.siteUrls)) {
      if (!visible.has(siteUrl)) {
        skipped.push({
          site_url: siteUrl,
          reason: 'Your Google account has no verified access to it',
        });
        continue;
      }
      const property = await this.properties.connectWithGoogle(siteUrl, row.id);
      if (property) added.push(property);
      else skipped.push({ site_url: siteUrl, reason: 'Already connected' });
    }
    for (const p of added) {
      await this.connections.record(
        ownerOf(req),
        req.user.userId,
        'property_added',
        p.site_url,
      );
    }
    void this.backfillInTurn(added);
    return {
      added: added.map((p) => ({ id: p.id, site_url: p.site_url })),
      skipped,
    };
  }

  @Delete('connection')
  @HttpCode(200)
  async disconnect(@Req() req: AuthedRequest) {
    return this.connections.disconnect(ownerOf(req), req.user.userId);
  }

  // ---- helpers -------------------------------------------------------------

  private async ownSites(
    req: AuthedRequest,
  ): Promise<{ row: GoogleConnection; sites: GscSite[] }> {
    if (req.user.impersonatedBy) {
      throw new ForbiddenException(
        "A preview does not open the client's Google account",
      );
    }
    const row = await this.connections.find(ownerOf(req));
    if (!row) throw new ConflictException('Connect Google first');
    try {
      const sites = await this.gsc.listSites({
        google_connection_id: row.id,
        workspace_id: row.workspace_id,
      });
      return {
        row,
        sites: sites.filter((s) => s.permissionLevel !== 'siteUnverifiedUser'),
      };
    } catch (err) {
      if (err instanceof GoogleReconnectError) {
        throw new ConflictException(err.message);
      }
      throw err;
    }
  }

  /** One after the other: a new account can bring many properties at once. */
  private async backfillInTurn(list: Property[]): Promise<void> {
    for (const p of list) {
      await this.sync.backfill(p).catch((err: Error) => {
        this.logger.error(`backfill of ${p.site_url}: ${err.message}`);
      });
    }
  }

  /** After a reconnect: re-check what this connection reads and catch up on missed days. */
  private async resume(list: Property[]): Promise<void> {
    for (const p of list) {
      try {
        const { property, justConnected } =
          await this.properties.checkAccess(p);
        if (justConnected) await this.sync.backfill(property);
      } catch (err) {
        this.logger.warn(
          `re-check of ${p.site_url}: ${(err as Error).message}`,
        );
      }
    }
  }
}
