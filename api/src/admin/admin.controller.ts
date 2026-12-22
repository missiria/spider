import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsString, Matches } from 'class-validator';
import { Request } from 'express';
import { ClientIp, fromWebServer } from '../auth/client-ip.throttler.guard';
import { AuthUser } from '../auth/jwt.strategy';
import { PASSWORD_MESSAGE, PASSWORD_RULE } from '../auth/password-rule';
import { ClientSupportService } from './client-support.service';
import { AdminService } from './admin.service';
import { SuperAdminGuard } from './super-admin.guard';

class SetPasswordDto {
  @IsString()
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
  password: string;
}

/** Back end of /x-dashboard. Signup review stays on /signups (same operator rule). */
@UseGuards(SuperAdminGuard)
@Controller('admin')
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly support: ClientSupportService,
  ) {}

  /** Cheap probe the web layout uses to decide between the page and a 404. */
  @Get('whoami')
  whoami(@Req() req: { user: AuthUser }) {
    return { email: req.user.email, super_admin: true };
  }

  @Get('overview')
  overview() {
    return this.admin.overview();
  }

  @Get('accounts')
  async accounts() {
    return { items: await this.admin.accounts() };
  }

  @Post('accounts/:id/deactivate')
  @HttpCode(204)
  deactivate(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: { user: AuthUser },
  ) {
    return this.admin.setActive(id, false, req.user.userId);
  }

  @Post('accounts/:id/reactivate')
  @HttpCode(204)
  reactivate(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: { user: AuthUser },
  ) {
    return this.admin.setActive(id, true, req.user.userId);
  }

  /**
   * MITP-1070: read-only session on a client account. The answer carries a token, so only the
   * Next route /auth/preview may call it (it puts the token in the httpOnly cookie).
   */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('accounts/:id/preview')
  preview(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: Request & { user: AuthUser },
    @ClientIp() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    if (!fromWebServer(req)) throw new ForbiddenException('Forbidden');
    return this.support.startPreview(id, req.user.userId, ip, userAgent);
  }

  /** MITP-1071: replaces the password and signs the account out everywhere. */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('accounts/:id/password')
  @HttpCode(204)
  setPassword(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: SetPasswordDto,
    @Req() req: { user: AuthUser },
    @ClientIp() ip: string,
  ) {
    return this.support.setPassword(id, body.password, req.user.userId, ip);
  }

  @Get('workspaces')
  async workspaces() {
    return { items: await this.admin.workspaceList() };
  }

  @Get('smtp')
  smtp() {
    return this.admin.smtp();
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('smtp/test')
  smtpTest(@Req() req: { user: AuthUser }) {
    return this.admin.smtpTest(req.user.userId);
  }
}
