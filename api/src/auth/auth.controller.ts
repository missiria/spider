import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Logger,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import {
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { SessionsService } from '../users/sessions.service';
import { UsersService } from '../users/users.service';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { PASSWORD_MESSAGE, PASSWORD_RULE } from './password-rule';
import { AllowInPreview } from './preview-read-only.guard';
import { Public } from './public.decorator';
import { AuthUser } from './jwt.strategy';
import { ClientIp } from './client-ip.throttler.guard';
import { SignupService } from './signup.service';
import { WorkspacesService } from '../workspaces/workspaces.service';

const NO_CONTROL_CHARS = /^[^\u0000-\u001f\u007f]*$/;
const NO_CONTROL_CHARS_MESSAGE = 'Must be a single line of text';

class RegisterDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  @Matches(NO_CONTROL_CHARS, { message: NO_CONTROL_CHARS_MESSAGE })
  name: string;

  @IsEmail()
  @MaxLength(255)
  email: string;

  @IsString()
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
  password: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Matches(NO_CONTROL_CHARS, { message: NO_CONTROL_CHARS_MESSAGE })
  company?: string;

  /** MISS-0204: where to go after confirming; only an accept-transfer path is kept */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  next?: string;
}

class ForgotPasswordDto {
  @IsEmail()
  email: string;
}

class VerifyEmailDto {
  @IsString()
  @MinLength(20)
  @MaxLength(128)
  token: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password: string;
}

class ResetPasswordDto {
  @IsString()
  @MinLength(20)
  @MaxLength(128)
  token: string;

  @IsString()
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
  password: string;
}

class LoginDto {
  @IsEmail()
  email: string;

  @IsString()
  @MinLength(1)
  password: string;
}

class UpdateMeDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  @Matches(NO_CONTROL_CHARS, { message: NO_CONTROL_CHARS_MESSAGE })
  name?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  /** Monday digest of new opportunities (MISS-0196) */
  @IsOptional()
  @IsBoolean()
  weekly_opportunities_email?: boolean;
}

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger('Auth');

  constructor(
    private readonly auth: AuthService,
    private readonly users: UsersService,
    private readonly signup: SignupService,
    private readonly sessions: SessionsService,
    private readonly workspaces: WorkspacesService,
  ) {}

  /** Always the same answer: whether the email already exists is not disclosed. */
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('register')
  @HttpCode(202)
  async register(@Body() body: RegisterDto, @ClientIp() ip: string) {
    this.logger.log(`register attempt ip=${ip}`);
    await this.signup.register(body);
    return { status: 'pending' };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('verify-email')
  @HttpCode(200)
  verifyEmail(@Body() body: VerifyEmailDto) {
    return this.signup.verifyEmail(body.token, body.password);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('forgot-password')
  @HttpCode(202)
  async forgotPassword(
    @Body() body: ForgotPasswordDto,
    @ClientIp() ip: string,
  ) {
    this.logger.log(`forgot-password ip=${ip}`);
    await this.signup.requestPasswordReset(body.email);
    return { status: 'sent' };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('reset-password')
  @HttpCode(204)
  async resetPassword(@Body() body: ResetPasswordDto) {
    const email = await this.signup.resetPassword(body.token, body.password);
    this.auth.clearFailures(email);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  async login(
    @Body() body: LoginDto,
    @ClientIp() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    try {
      const res = await this.auth.login(
        body.email,
        body.password,
        ip,
        userAgent,
      );
      this.logger.log(`login ok user=${res.user.id} ip=${ip}`);
      return res;
    } catch (err) {
      this.logger.warn(`login failed email=${body.email} ip=${ip}`);
      throw err;
    }
  }

  @Get('me')
  async me(@Req() req: { user: AuthUser }) {
    const user = await this.users.findById(req.user.userId);
    if (!user) return req.user;
    // shown next to the account in the switcher (MISS-0206)
    const workspace = await this.workspaces.get(req.user.workspaceId);
    return {
      ...this.users.toMe(user),
      workspace_name: workspace.name,
      // MITP-1070: the web app shows the preview banner when this is set
      ...(req.user.impersonatedBy
        ? { impersonated_by: req.user.impersonatedBy.email }
        : {}),
    };
  }

  @Patch('me')
  async updateMe(@Req() req: { user: AuthUser }, @Body() body: UpdateMeDto) {
    const user = await this.users.updateProfile(req.user.userId, body);
    return this.users.toMe(user);
  }

  /**
   * Sign-out of this browser (MISS-0199): the web app's DELETE /auth/session calls this with
   * the cookie token before clearing the cookie, so the token is dead server-side too and
   * the member shows offline at once. Other devices keep their own sessions.
   */
  @AllowInPreview()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: { user: AuthUser }) {
    if (req.user.sessionId) {
      await this.sessions.end(req.user.sessionId, req.user.userId);
    }
  }

  /** "Sign out everywhere": every token issued so far for this account stops working. */
  @Post('revoke-sessions')
  @HttpCode(204)
  async revokeSessions(@Req() req: { user: AuthUser }) {
    const user = await this.users.findById(req.user.userId);
    if (user) await this.users.revokeSessions(user);
  }
}
