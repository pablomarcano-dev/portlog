import { NominationsModule } from '../nominations/nominations.module.js';
import { GroupEmailController } from './group-email.controller.js';
import { GroupEmailService } from './group-email.service.js';
import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { DispatchController } from './dispatch.controller.js';
import { DispatchService } from './dispatch.service.js';
import { EtaAlertCron } from './eta-alert.cron.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { EmailModule } from '../email/email.module.js';
import { PdfModule } from '../pdf/pdf.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    PrismaModule,
    NominationsModule,
    EmailModule,
    PdfModule,
    StorageModule,
    AttachmentsModule,
  ],
  controllers: [DispatchController, GroupEmailController],
  providers: [DispatchService, EtaAlertCron, GroupEmailService],
  exports: [DispatchService],
})
export class DispatchModule {}
