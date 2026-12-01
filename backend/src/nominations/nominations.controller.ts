import { UseInterceptors } from '@nestjs/common';
import { EmailSendInterceptor } from '../email/email-send.interceptor.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { NominationsService } from './nominations.service.js';
import { Roles } from '../auth/roles.decorator.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import {
  operationalUpdateComposeQuerySchema,
  type OperationalUpdateComposeQuery,
  NominationCreateSchema,
  NominationUpdateSchema,
  NominationStatusTransitionSchema,
  NominationListQuerySchema,
  etaRecordSaveSchema,
  SofTimesheetInputSchema,
  NominationCargoUpdateInputSchema,
  type NominationCargoUpdateInput,
  sendNominationEmailSchema,
  sendEmailReceiptQuerySchema,
  NominationMessageSourceSchema,
  type NominationMessageSource,
  type SendEmailReceiptQuery,
  type NominationCreateInput,
  type NominationUpdateInput,
  type NominationStatusTransition,
  type NominationListQuery,
  type EtaRecordSaveInput,
  type SofTimesheetInput,
  type SendNominationEmailInput,
} from '@portlog/schemas';
import type { RequestUser } from '../auth/jwt.strategy.js';
import {
  CreateNominationClientDto,
  UpdateNominationClientDto,
} from './dto/nomination-client.dto.js';

@Controller('nominations')
@Roles('OPS', 'ADM')
export class NominationsController {
  constructor(private readonly svc: NominationsService) {}

  @Post()
  @Roles('ADM', 'FLT')
  create(
    @Body(new ZodValidationPipe(NominationCreateSchema)) body: NominationCreateInput,
    @Req() req: { user: RequestUser },
  ) {
    return this.svc.create(body, req.user.sub);
  }

  @Get()
  list(
    @Query(new ZodValidationPipe(NominationListQuerySchema)) query: NominationListQuery,
    @Req() req: { user: RequestUser },
  ) {
    return this.svc.list(query, req.user.branchId ?? (req.user.role === 'OPS' ? null : undefined));
  }

  @Get(':id')
  byId(@Param('id', ParseUUIDPipe) id: string, @Req() req: { user: RequestUser }) {
    return this.svc.getById(id, req.user.role !== 'OPS');
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(NominationUpdateSchema)) body: NominationUpdateInput,
    @Req() req: { user: RequestUser },
  ) {
    return this.svc.update(id, body, req.user.sub, req.user.role !== 'OPS');
  }

  @Post(':id/transition')
  @Roles('ADM', 'FLT')
  transition(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(NominationStatusTransitionSchema)) body: NominationStatusTransition,
    @Req() req: { user: RequestUser },
  ) {
    return this.svc.transition(id, body, req.user.sub);
  }

  @Delete(':id')
  delete() {
    return this.svc.delete();
  }

  // ---------------------------------------------------------------------------
  // NominationClient sub-resource
  // ---------------------------------------------------------------------------

  @Get(':id/messages')
  getMessages(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.getNominationMessages(id);
  }

  @Get(':id/compose/:actionType')
  getComposeData(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('actionType') actionType: string,
    @Query(new ZodValidationPipe(operationalUpdateComposeQuerySchema))
    options: OperationalUpdateComposeQuery,
    @Req() req: { user: RequestUser },
  ) {
    return this.svc.getComposeData(id, actionType, { userId: req.user.sub }, options);
  }

  @Patch(':id/cargo-update')
  @Roles('OPS', 'ADM', 'FLT')
  updateCargo(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(NominationCargoUpdateInputSchema)) body: NominationCargoUpdateInput,
    @Req() req: { user: RequestUser },
  ) {
    return this.svc.updateCargo(id, body, req.user.role !== 'OPS');
  }

  @Patch(':id/parcels')
  @Roles('ADM', 'FLT')
  @HttpCode(HttpStatus.NO_CONTENT)
  updateParcels(@Param('id', ParseUUIDPipe) id: string, @Body() body: { parcels: unknown[] }) {
    return this.svc.updateParcels(id, body.parcels);
  }

  @Post(':id/send-email')
  @UseInterceptors(EmailSendInterceptor)
  @HttpCode(HttpStatus.NO_CONTENT)
  async sendEmail(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(sendNominationEmailSchema)) body: SendNominationEmailInput,
    @Req() req: { user: RequestUser },
    @Query(new ZodValidationPipe(sendEmailReceiptQuerySchema)) query: SendEmailReceiptQuery,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const receipt = await this.svc.sendEmail(id, body, req.user.sub);
    if (query.receipt === 'true') {
      reply.code(HttpStatus.OK);
      return receipt;
    }
    // Preserve the existing empty 204 response for clients without the opt-in.
    return undefined;
  }

  @Post(':id/messages/:source/:messageId/resend')
  @UseInterceptors(EmailSendInterceptor)
  resendMessage(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('source', new ZodValidationPipe(NominationMessageSourceSchema))
    source: NominationMessageSource,
    @Param('messageId') messageId: string,
    @Req() req: { user: RequestUser },
  ) {
    return this.svc.resendMessage(id, source, messageId, req.user.sub);
  }

  @Get(':id/eta')
  getEtaRecord(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.getEtaRecord(id);
  }

  @Put(':id/eta')
  saveEtaRecord(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(etaRecordSaveSchema)) body: EtaRecordSaveInput,
  ) {
    return this.svc.saveEtaRecord(id, body);
  }

  @Get(':id/clients')
  @Roles('ADM', 'FLT')
  listClients(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.listClients(id);
  }

  @Get(':id/client-email-context')
  clientEmailContext(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.clientEmailContext(id);
  }

  @Get(':id/nomination-instructions.docx')
  async nominationInstructions(@Param('id', ParseUUIDPipe) id: string, @Res() reply: FastifyReply) {
    const file = await this.svc.generateNominationInstructions(id);
    await reply
      .header(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      )
      .header('Content-Disposition', `attachment; filename="${file.filename}"`)
      .send(file.buffer);
  }

  @Post(':id/clients')
  @Roles('ADM', 'FLT')
  addClient(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateNominationClientDto) {
    return this.svc.addClient(id, dto);
  }

  @Patch(':id/clients/:clientId')
  @Roles('ADM', 'FLT')
  updateClient(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Body() dto: UpdateNominationClientDto,
  ) {
    return this.svc.updateClient(id, clientId, dto);
  }

  @Delete(':id/clients/:clientId')
  @Roles('ADM', 'FLT')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeClient(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('clientId', ParseUUIDPipe) clientId: string,
  ) {
    return this.svc.removeClient(id, clientId);
  }

  // ---------------------------------------------------------------------------
  // SOF Timesheet sub-resource
  // ---------------------------------------------------------------------------

  @Get(':id/sof')
  getSof(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.getSofTimesheet(id);
  }

  @Put(':id/sof')
  saveSof(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(SofTimesheetInputSchema)) body: SofTimesheetInput,
  ) {
    return this.svc.saveSofTimesheet(id, body);
  }
}
