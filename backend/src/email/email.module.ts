import { EmailDeliveryService } from './email-delivery.service.js';
import { EmailSendInterceptor } from './email-send.interceptor.js';
import { Module } from '@nestjs/common';
import { EmailService } from './email.service.js';
import { TestEmailController } from './test-email.controller.js';
import { OperationalEmailSenderService } from './operational-email-sender.service.js';

const isTestMode = process.env['NODE_ENV'] === 'test';

@Module({
  controllers: isTestMode ? [TestEmailController] : [],
  providers: [
    EmailService,
    OperationalEmailSenderService,
    EmailDeliveryService,
    EmailSendInterceptor,
  ],
  exports: [EmailService, EmailDeliveryService, EmailSendInterceptor],
})
export class EmailModule {}
