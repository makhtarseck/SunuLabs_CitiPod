import { ADMIN_APP_ROLES, OPERATOR_APP_ROLES } from '@citipod/shared';
import { Controller, Get, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { type AuthenticatedUser, CurrentUser } from '../../auth/authenticated-user.js';
import { Roles } from '../../auth/roles.decorator.js';

/** Routes techniques : elles permettent de vérifier l'authentification et les rôles. */
@ApiTags('accès')
@ApiBearerAuth()
@Controller('v1/access')
export class AccessController {
  @Get('me')
  me(@CurrentUser() user: AuthenticatedUser): AuthenticatedUser {
    return user;
  }

  @Get('operator')
  @Roles(...OPERATOR_APP_ROLES)
  @HttpCode(HttpStatus.NO_CONTENT)
  operator(): void {}

  @Get('admin')
  @Roles(...ADMIN_APP_ROLES)
  @HttpCode(HttpStatus.NO_CONTENT)
  admin(): void {}
}
