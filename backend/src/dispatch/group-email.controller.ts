import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseInterceptors,
} from '@nestjs/common';
import {
  groupEmailOptionsQuerySchema,
  groupEmailPlanSchema,
  groupEmailSendSchema,
  type GroupEmailOptionsQuery,
  type GroupEmailPlan,
  type GroupEmailSend,
} from '@portlog/schemas';
import { Roles } from '../auth/roles.decorator.js';
import type { RequestUser } from '../auth/jwt.strategy.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { EmailSendInterceptor } from '../email/email-send.interceptor.js';
import { GroupEmailService } from './group-email.service.js';

@Controller('nominations')
@Roles('OPS', 'ADM', 'FLT')
export class GroupEmailController {
  constructor(private readonly service: GroupEmailService) {}
  @Get(':id/group-email-options')
  options(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(groupEmailOptionsQuerySchema)) query: GroupEmailOptionsQuery,
  ) {
    return this.service.options(id, query);
  }
  @Post(':id/group-email-preview')
  preview(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(groupEmailPlanSchema)) body: GroupEmailPlan,
  ) {
    return this.service.preview(id, body);
  }
  @Post(':id/group-email-send')
  @UseInterceptors(EmailSendInterceptor)
  send(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(groupEmailSendSchema)) body: GroupEmailSend,
    @Req() req: { user: RequestUser },
  ) {
    return this.service.send(id, body, req.user.sub);
  }
}
