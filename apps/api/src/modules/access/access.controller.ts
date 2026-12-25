import { ADMIN_APP_ROLES, OPERATOR_APP_ROLES } from '@citipod/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { type Actor, CurrentActor, type Principal } from '../../auth/principal.js';
import { AllowTerminal, Roles } from '../../auth/roles.decorator.js';
import { ApiZodBody, ApiZodQuery, ZodPipe } from '../../common/zod.js';
import {
  AuthorizationsService,
  type GrantInput,
  grantSchema,
  type ListAuthorizations,
  listAuthorizationsSchema,
} from './authorizations.service.js';

@ApiTags('accès')
@ApiBearerAuth()
@Controller('v1/access')
export class AccessController {
  constructor(private readonly authorizations: AuthorizationsService) {}

  /** Identité vue par l'API : personnel ou borne. */
  @Get('me')
  @AllowTerminal()
  @Roles('super_admin', 'agency_admin', 'supervisor', 'technician', 'operator')
  me(@CurrentActor() actor: Actor): Principal {
    return actor.principal;
  }

  @Get('operator')
  @Roles(...OPERATOR_APP_ROLES)
  @HttpCode(HttpStatus.NO_CONTENT)
  operator(): void {}

  @Get('admin')
  @Roles(...ADMIN_APP_ROLES)
  @HttpCode(HttpStatus.NO_CONTENT)
  admin(): void {}

  @Get('authorizations')
  @Roles('super_admin', 'agency_admin')
  @ApiZodQuery(listAuthorizationsSchema)
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodPipe(listAuthorizationsSchema)) query: ListAuthorizations,
  ) {
    return this.authorizations.list(actor, query);
  }

  @Post('authorizations')
  @Roles('super_admin', 'agency_admin')
  @ApiZodBody(grantSchema)
  grant(@CurrentActor() actor: Actor, @Body(new ZodPipe(grantSchema)) input: GrantInput) {
    return this.authorizations.grant(actor, input);
  }

  @Delete('authorizations/:id')
  @Roles('super_admin', 'agency_admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  revoke(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.authorizations.revoke(actor, id);
  }
}
