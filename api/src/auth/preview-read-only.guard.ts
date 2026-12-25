import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthUser } from './jwt.strategy';

const ALLOW_IN_PREVIEW = 'allowInPreview';
/** A write that stays possible during a preview (only ending the preview itself). */
export const AllowInPreview = () => SetMetadata(ALLOW_IN_PREVIEW, true);

const READ_METHODS = ['GET', 'HEAD', 'OPTIONS'];

/**
 * MITP-1070: a super admin viewing a client account can look, never change. Global and
 * deny-by-default, so an endpoint added later is covered without remembering this rule.
 */
@Injectable()
export class PreviewReadOnlyGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context
      .switchToHttp()
      .getRequest<{ user?: AuthUser; method: string }>();
    if (!req.user?.impersonatedBy || READ_METHODS.includes(req.method)) {
      return true;
    }
    if (
      this.reflector.get<boolean>(ALLOW_IN_PREVIEW, context.getHandler()) ===
      true
    ) {
      return true;
    }
    throw new ForbiddenException(
      'Read-only preview: exit the preview to make changes',
    );
  }
}
