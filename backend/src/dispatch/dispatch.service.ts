import { sofActivitySubject } from '@portlog/schemas';
import {
  NOMINATION_ROUTING_SELECT,
  alwaysCopyEmails,
  uniqueEnvelope,
} from '../nominations/nomination-routing.js';
import { NominationsService } from '../nominations/nominations.service.js';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  InternalServerErrorException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { EmailService } from '../email/email.service.js';
import { wrapPlainTextEmailBody } from '../email/email-body.util.js';
import { PdfService } from '../pdf/pdf.service.js';
import { StorageService } from '../storage/storage.service.js';
import { AttachmentsService } from '../attachments/attachments.service.js';
import { appendBranchCc } from '../email/email-address.util.js';
import { type SendSubDocumentInput, type SubDocExtraData } from '@portlog/schemas';
import type { PedrSubDocumentType } from '@portlog/schemas';

// Full nomination include needed to build PDF template data
const NOMINATION_INCLUDE = {
  alwaysCopyGroup: NOMINATION_ROUTING_SELECT.alwaysCopyGroup,
  shipParticular: { select: { id: true, name: true, imoNumber: true } },
  branch: { select: { emails: true, contactEmails: true, centralEmails: true } },
  opPort: { select: { id: true, name: true, abbreviation: true } },
  pier: { select: { id: true, name: true } },
  lastPort: { select: { id: true, name: true } },
  nextPort: { select: { id: true, name: true } },
  nominationClients: { orderBy: { sortOrder: 'asc' as const } },
} as const;

@Injectable()
export class DispatchService {
  private readonly logger = new Logger(DispatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    private readonly pdfService: PdfService,
    private readonly storageService: StorageService,
    private readonly attachmentsService: AttachmentsService,
    private readonly nominations: NominationsService,
  ) {}

  async sendSubDocument(
    pedrId: string,
    dto: SendSubDocumentInput,
    userId: string,
    reservedDispatchId?: string,
  ) {
    const {
      subDocType,
      toAddresses,
      ccAddresses,
      bccAddresses,
      subject: requestedSubject,
      bodyText,
      extraData,
      attachmentIds,
    } = dto;

    // 1. Fetch PEDR + nomination data
    const pedr = await this.prisma.pedr.findUnique({
      where: { id: pedrId },
      select: {
        id: true,
        currentStage: true,
        nomination: {
          select: {
            id: true,
            branchId: true,
            correlative: true,
            voyageNumber: true,
            etaDate: true,
            parcels: true,
            ...NOMINATION_INCLUDE,
          },
        },
      },
    });

    if (!pedr) {
      throw new NotFoundException(`PEDR ${pedrId} not found.`);
    }

    const { nomination } = pedr;
    let subject = requestedSubject;
    if (dto.sofSubjectActivityId) {
      if (subDocType !== 'SOF' && subDocType !== 'SOF_INTERIM') {
        throw new BadRequestException('Activity subjects are available only for SOF messages.');
      }
      const activity = await this.prisma.sofSubjectActivity.findUnique({
        where: { id: dto.sofSubjectActivityId },
      });
      if (!activity?.active)
        throw new BadRequestException('Choose an active SOF subject activity.');
      const requestedSuffix = requestedSubject.split('::').slice(1).join('::').trim();
      if (requestedSuffix && requestedSuffix !== activity.label) {
        throw new BadRequestException(
          'The activity label changed. Select the activity again before sending.',
        );
      }
      subject = sofActivitySubject(requestedSubject, activity.label);
      if (subject.length > 500) throw new BadRequestException('Subject exceeds 500 characters.');
    }

    const normalized = uniqueEnvelope(
      toAddresses,
      appendBranchCc([...ccAddresses, ...alwaysCopyEmails(nomination)], nomination.branch),
      bccAddresses ?? [],
    );
    const resolvedCcAddresses = normalized.ccAddresses;

    // Resolve a client name from the nomination's roster by its Type row
    // (case-insensitive). Returns '' when the type isn't present or is unfilled.
    const clientName = (type: string): string =>
      (
        nomination.nominationClients?.find(
          (c) => c.type.trim().toLowerCase() === type.toLowerCase(),
        )?.name ?? ''
      ).trim();

    // 2. Build template data based on sub-document type
    const baseData: Record<string, unknown> = {
      vesselName: nomination.shipParticular?.name ?? '',
      imoNumber: nomination.shipParticular?.imoNumber ?? '',
      portName: nomination.opPort?.name ?? '',
      portAbbrev: nomination.opPort?.abbreviation ?? '',
      eta: nomination.etaDate ? nomination.etaDate.toISOString() : '',
      correlative: nomination.correlative,
      voyageNumber: nomination.voyageNumber,
      // Derived from the nomination client roster (Charterer / Owner / Operator).
      // Templates currently render {{chartererName}}; the rest are kept in sync
      // for any template that references them.
      charterer: clientName('Charterer'),
      chartererName: clientName('Charterer'),
      owner: clientName('Head Owner') || clientName('Disponent Owner'),
      operator: clientName('Commercial Operator') || clientName('Technical Operator'),
      agentName: '',
      sentAt: new Date().toISOString(),
    };

    // 2b. For SOF: fetch events ordered by occurredAt asc (server-side; no extraData needed)
    // 2c. For CARGO_UPDATE: compute update number from prior dispatches
    let cargoUpdateNumber = 1;
    if (subDocType === 'CARGO_UPDATE') {
      const count = await this.prisma.emailDispatch.count({
        where: { pedrId, subDocType: 'CARGO_UPDATE' },
      });
      cargoUpdateNumber = count + 1;
    }

    if (subDocType === 'SOF' || subDocType === 'SOF_INTERIM') {
      let prior = await this.prisma.emailDispatch.count({
        where: { pedrId, subDocType, sentAt: { not: null } },
      });
      if (reservedDispatchId) {
        const reserved = await this.prisma.emailDispatch.findUniqueOrThrow({
          where: { id: reservedDispatchId },
          select: { groupReportKey: true },
        });
        const history = await this.prisma.emailDispatch.findMany({
          where: { pedrId, subDocType, sentAt: { not: null } },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { id: true, groupReportKey: true },
        });
        const reports = [...new Set(history.map((row) => row.groupReportKey ?? row.id))];
        const existing = reserved.groupReportKey ? reports.indexOf(reserved.groupReportKey) : -1;
        // Sending the same report to a second audience is not an amendment.
        prior = existing < 0 ? reports.length : existing;
      }
      const composed = await this.nominations.getComposeData(nomination.id, subDocType, { userId });
      Object.assign(baseData, {
        revisionNumber: prior + 1,
        revisionLabel: prior === 0 ? 'Original' : `Amendment ${prior}`,
        sofTitle:
          subDocType === 'SOF_INTERIM' ? 'INTERIM STATEMENT OF FACTS' : 'FINAL STATEMENT OF FACTS',
        sofBody: reservedDispatchId ? (bodyText ?? composed.bodyText) : composed.bodyText,
      });
    }
    const pdfType = subDocType === 'SOF_INTERIM' ? 'SOF' : subDocType;

    const templateData = this.buildTemplateData(
      pdfType as PedrSubDocumentType,
      baseData,
      nomination,
      extraData,
      cargoUpdateNumber,
    );

    // 3. Generate PDF
    const includeGeneratedPdf = subDocType !== 'SOF_INTERIM';
    let pdfBuffer: Buffer | undefined;
    try {
      if (includeGeneratedPdf)
        pdfBuffer = await this.pdfService.renderSubDocument(
          pdfType as PedrSubDocumentType,
          templateData,
        );
    } catch (err) {
      this.logger.error({
        event: 'dispatch.pdf.error',
        pedrId,
        subDocType,
        err,
      });
      throw new InternalServerErrorException('PDF generation failed');
    }

    // 4. Upload PDF to MinIO
    const filename = `${subDocType.toLowerCase()}-${Date.now()}.pdf`;
    const storageKey = `dispatches/${pedrId}/${filename}`;
    let pdfStorageKey: string | null = null;

    try {
      if (pdfBuffer) {
        await this.storageService.uploadFile(storageKey, pdfBuffer, 'application/pdf');
        pdfStorageKey = storageKey;
      }
    } catch (err) {
      this.logger.warn({
        event: 'dispatch.storage.warn',
        pedrId,
        subDocType,
        err,
        message: 'MinIO unavailable — proceeding without storage',
      });
      // Non-fatal: email will still be sent, storage key will be null
    }

    // 4b. Resolve any user-uploaded attachments up front so a bad id / oversize
    // fails fast before we record the dispatch. Returns [] when none requested
    // (so a MinIO outage still doesn't block PDF-only sends).
    const userAttachments = await this.attachmentsService.resolveForSend(attachmentIds ?? []);

    // 4c. The drawer composes plain text; this is where it becomes the HTML that
    // goes on the wire, and what the dispatch row records as sent. `defaultBody`
    // already emits HTML, so it passes through the wrapper untouched.
    const emailBody = wrapPlainTextEmailBody(
      bodyText ||
        (subDocType === 'SOF' || subDocType === 'SOF_INTERIM'
          ? String(baseData['sofBody'] ?? '')
          : this.defaultBody(pdfType as PedrSubDocumentType, baseData)),
    );

    // 5. Create EmailDispatch record (PENDING — sentAt is null until send succeeds)
    const data = {
      pedrId,
      subDocType,
      toAddresses: normalized.toAddresses,
      ccAddresses: resolvedCcAddresses,
      bccAddresses: normalized.bccAddresses,
      subject,
      bodyHtml: emailBody,
      pdfStorageKey,
      generatedPdfExpected: includeGeneratedPdf,
      sentById: userId,
    };
    const dispatch = reservedDispatchId
      ? await this.prisma.emailDispatch.update({ where: { id: reservedDispatchId }, data })
      : await this.prisma.emailDispatch.create({ data });

    // 6. Send email
    try {
      await this.attachmentsService.linkToEmailDispatch(attachmentIds ?? [], dispatch.id);
      await this.emailService.send({
        operationalContext: { userId, branchId: nomination.branchId },
        to: normalized.toAddresses,
        cc: resolvedCcAddresses,
        bcc: normalized.bccAddresses,
        subject,
        html: emailBody,
        attachments: [
          ...(pdfBuffer ? [{ filename, content: pdfBuffer, contentType: 'application/pdf' }] : []),
          ...userAttachments,
        ],
      });

      // 7. Mark sentAt + link uploaded attachments to this dispatch (audit trail)
      const updated = await this.prisma.emailDispatch.update({
        where: { id: dispatch.id },
        data: { sentAt: new Date() },
      });

      this.logger.log({
        event: 'dispatch.sent',
        dispatchId: dispatch.id,
        pedrId,
        subDocType,
        userId,
      });

      return updated;
    } catch (err) {
      // Record the error but don't delete the dispatch record
      await this.prisma.emailDispatch.update({
        where: { id: dispatch.id },
        data: { error: err instanceof Error ? err.message : String(err) },
      });

      this.logger.error({
        event: 'dispatch.send.error',
        dispatchId: dispatch.id,
        pedrId,
        subDocType,
        err,
      });

      throw new InternalServerErrorException('Email send failed — dispatch recorded with error', {
        cause: err,
      });
    }
  }

  async getDispatches(pedrId: string) {
    const pedr = await this.prisma.pedr.findUnique({
      where: { id: pedrId },
      select: { id: true },
    });

    if (!pedr) {
      throw new NotFoundException(`PEDR ${pedrId} not found.`);
    }

    const items = await this.prisma.emailDispatch.findMany({
      where: { pedrId },
      orderBy: { createdAt: 'desc' },
    });

    return { items };
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private buildTemplateData(
    type: PedrSubDocumentType,
    base: Record<string, unknown>,
    nomination: {
      pier?: { name: string } | null | undefined;
      lastPort?: { name: string } | null | undefined;
      nextPort?: { name: string } | null | undefined;
      parcels?: unknown;
    },
    extraData?: SubDocExtraData,
    cargoUpdateNumber = 1,
  ): Record<string, unknown> {
    switch (type) {
      case 'ACKNOWLEDGEMENT':
        return {
          ...base,
          // acknowledgement.hbs uses chartererName, agentName, cargoName
          cargoName: this.extractCargoName(nomination.parcels),
          remarks: null,
        };

      case 'PREARRIVAL':
        return {
          ...base,
          berthPort: nomination.pier?.name ?? '',
          lastPort: nomination.lastPort?.name ?? '',
          nextPort: nomination.nextPort?.name ?? '',
          // prearrival.hbs uses cargoName, agentName
          cargoName: this.extractCargoName(nomination.parcels),
          flagName: '',
          etb: '',
          quantity: '',
          requirements: null,
        };

      case 'ETA_ETB':
        return {
          ...base,
          // base already contains eta from nomination.etaDate
          etb: extraData?.etb ?? '',
          berthNumber: extraData?.berthNumber ?? '',
          etcDate: extraData?.etcDate ?? '',
          remarks: null,
        };

      case 'NOR':
        return {
          ...base,
          berthPort: nomination.pier?.name ?? '',
          cargoName: this.extractCargoName(nomination.parcels),
          norTenderedAt: extraData?.norTenderedAt ?? '',
          norAcceptedAt: extraData?.norAcceptedAt ?? '',
          layTimeCommences: extraData?.layTimeCommences ?? '',
        };

      case 'SOF':
        return { ...base, generatedAt: new Date().toISOString() };

      case 'CARGO_UPDATE':
        return {
          ...base,
          cargoName: this.extractCargoName(nomination.parcels),
          blQuantity: extraData?.blQuantity ?? '',
          blDate: extraData?.blDate ?? '',
          vesselFigure: extraData?.vesselFigure ?? '',
          shoreFigure: extraData?.shoreFigure ?? '',
          remarks: extraData?.remarks ?? null,
          updateNumber: cargoUpdateNumber,
          generatedAt: new Date().toISOString(),
        };

      default:
        return base;
    }
  }

  private extractCargoName(parcels: unknown): string {
    if (!Array.isArray(parcels)) return '';
    const first = parcels[0];
    if (first && typeof first === 'object' && 'product' in first) {
      return String((first as Record<string, unknown>)['product'] ?? '');
    }
    return '';
  }

  private defaultBody(type: PedrSubDocumentType, data: Record<string, unknown>): string {
    const vessel = String(data['vesselName'] ?? '');
    const port = String(data['portName'] ?? '');
    switch (type) {
      case 'ACKNOWLEDGEMENT':
        return `<p>Please find attached the Acknowledgement of Nomination for vessel <strong>${vessel}</strong> at port <strong>${port}</strong>.</p>`;
      case 'PREARRIVAL':
        return `<p>Please find attached the Pre-Arrival Notification for vessel <strong>${vessel}</strong> at port <strong>${port}</strong>.</p>`;
      case 'ETA_ETB':
        return `<p>Please find attached the ETA/ETB Notice for vessel <strong>${vessel}</strong> at port <strong>${port}</strong>.</p>`;
      case 'NOR':
        return `<p>Please find attached the Notice of Readiness for vessel <strong>${vessel}</strong> at port <strong>${port}</strong>.</p>`;
      case 'SOF':
        return `<p>Please find attached the Statement of Facts for vessel <strong>${vessel}</strong> at port <strong>${port}</strong>.</p>`;
      case 'CARGO_UPDATE':
        return `<p>Please find attached the Cargo Update for vessel <strong>${vessel}</strong> at port <strong>${port}</strong>.</p>`;
      default:
        return `<p>Please find the attached document for vessel <strong>${vessel}</strong>.</p>`;
    }
  }
}
