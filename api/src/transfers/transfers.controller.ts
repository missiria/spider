import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsEmail, IsString, Matches, MaxLength } from 'class-validator';
import { AuthUser } from '../auth/jwt.strategy';
import { Roles } from '../auth/roles.guard';
import { TRANSFER_CODE_RE } from './transfer-rules';
import { TransfersService } from './transfers.service';

class InviteDto {
  @IsEmail()
  @MaxLength(255)
  email: string;

  @IsString()
  @MaxLength(255)
  email_confirm: string;
}

class CodeDto {
  @IsString()
  @Matches(TRANSFER_CODE_RE, { message: 'Invalid transfer code' })
  code: string;
}

type Req = { user: AuthUser };

/** Seller actions on one property of the caller's workspace (admins only). */
@Controller('properties/:id/transfer')
@Roles('admin')
export class PropertyTransferController {
  constructor(private readonly transfers: TransfersService) {}

  @Get()
  state(@Param('id', ParseIntPipe) id: number) {
    return this.transfers.stateFor(id);
  }

  @Post('unlock')
  @HttpCode(200)
  unlock(@Param('id', ParseIntPipe) id: number, @Req() req: Req) {
    return this.transfers.unlock(id, req.user);
  }

  @Post('lock')
  @HttpCode(200)
  lock(@Param('id', ParseIntPipe) id: number, @Req() req: Req) {
    return this.transfers.lock(id, req.user);
  }

  @Post('invite')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(201)
  invite(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: InviteDto,
    @Req() req: Req,
  ) {
    return this.transfers.invite(id, body.email, body.email_confirm, req.user);
  }
}

@Controller('transfers')
export class TransfersController {
  constructor(private readonly transfers: TransfersService) {}

  @Get()
  list(@Query('direction') direction: string | undefined, @Req() req: Req) {
    const d = direction ?? 'outgoing';
    if (d !== 'outgoing' && d !== 'incoming') {
      throw new BadRequestException('direction must be outgoing or incoming');
    }
    return this.transfers.list(d, req.user).then((items) => ({ items }));
  }

  /** Accept page data. Rate limited: the code is the secret. */
  @Post('preview')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  preview(@Body() body: CodeDto, @Req() req: Req) {
    return this.transfers.preview(body.code, req.user);
  }

  @Post('accept')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  accept(@Body() body: CodeDto, @Req() req: Req) {
    return this.transfers.accept(body.code, req.user);
  }

  @Get(':id/events')
  history(@Param('id', ParseIntPipe) id: number, @Req() req: Req) {
    return this.transfers.history(id, req.user).then((items) => ({ items }));
  }

  /** Signed-in recipient can review and accept their own invitation without an email code. */
  @Get(':id/preview')
  @Roles('admin')
  previewIncoming(@Param('id', ParseIntPipe) id: number, @Req() req: Req) {
    return this.transfers.previewById(id, req.user);
  }

  @Post(':id/accept')
  @Roles('admin')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  acceptIncoming(@Param('id', ParseIntPipe) id: number, @Req() req: Req) {
    return this.transfers.acceptById(id, req.user);
  }

  @Post(':id/resend')
  @Roles('admin')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  resend(@Param('id', ParseIntPipe) id: number, @Req() req: Req) {
    return this.transfers.resend(id, req.user);
  }

  @Post(':id/cancel')
  @Roles('admin')
  @HttpCode(200)
  cancel(@Param('id', ParseIntPipe) id: number, @Req() req: Req) {
    return this.transfers.cancel(id, req.user);
  }
}
