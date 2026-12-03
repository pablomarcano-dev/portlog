import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { PdfService } from '../pdf/pdf.service.js';
import { StorageService } from '../storage/storage.service.js';
import { EmailService } from '../email/email.service.js';
import { wrapPlainTextEmailBody } from '../email/email-body.util.js';
import { AttachmentsService } from '../attachments/attachments.service.js';
import { appendBranchCc } from '../email/email-address.util.js';
import {
  type CreateSHDocumentInput,
  type UpdateSHDocumentInput,
  type SendShDocumentInput,
  type SHDocumentDto,
} from '@portlog/schemas';

const TEMPLATE_MAP: Record<string, string> = {
  SH_66A: 'sh-66a.hbs',
  SH_09A: 'sh-09a.hbs',
  SH_28A: 'sh-28a.hbs',
  SH_29A: 'sh-29a.hbs',
};

@Injectable()
export class SHDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pdf: PdfService,
    private readonly storage: StorageService,
    private readonly email: EmailService,
    private readonly attachments: AttachmentsService,
  ) {}

  async create(
    nominationId: string,
    dto: CreateSHDocumentInput,
    userId: string,
  ): Promise<SHDocumentDto> {
    await this.assertNominationExists(nominationId);
    const doc = await this.prisma.sHDocument.create({
      data: {
        nominationId,
        type: dto.type,
        title: dto.title ?? null,
        data: dto.data ?? {},
        createdById: userId,
      },
      include: { createdBy: { select: { id: true, email: true } } },
    });
    return this.toDto(doc);
  }

  async list(nominationId: string): Promise<SHDocumentDto[]> {
    await this.assertNominationExists(nominationId);
    const docs = await this.prisma.sHDocument.findMany({
      where: { nominationId },
      include: { createdBy: { select: { id: true, email: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return docs.map((d) => this.toDto(d));
  }

  async findOne(nominationId: string, shId: string): Promise<SHDocumentDto> {
    const doc = await this.prisma.sHDocument.findFirst({
      where: { id: shId, nominationId },
      include: { createdBy: { select: { id: true, email: true } } },
    });
    if (!doc) throw new NotFoundException(`SHDocument ${shId} not found`);
    return this.toDto(doc);
  }

  async update(
    nominationId: string,
    shId: string,
    dto: UpdateSHDocumentInput,
  ): Promise<SHDocumentDto> {
    const doc = await this.getOrThrow(nominationId, shId);
    if (doc.status === 'SENT') throw new ConflictException('Document has been sent — read-only');
    if (doc.status === 'FINALIZED')
      throw new ForbiddenException('Finalized documents cannot be edited');
    const updated = await this.prisma.sHDocument.update({
      where: { id: shId },
      data: {
        title: dto.title !== undefined ? dto.title : doc.title,
        data: dto.data,
      },
      include: { createdBy: { select: { id: true, email: true } } },
    });
    return this.toDto(updated);
  }

  async finalize(nominationId: string, shId: string): Promise<SHDocumentDto> {
    const doc = await this.getOrThrow(nominationId, shId);
    if (doc.status === 'SENT') throw new ConflictException('Document has been sent — read-only');
    if (doc.status === 'FINALIZED') throw new ConflictException('Already finalized');
    if (doc.type === 'COMMENT' || doc.type === 'OTHER') {
      throw new BadRequestException(`${doc.type} documents cannot be finalized`);
    }
    this.validateDataForFinalize(doc.type, doc.data);
    const updated = await this.prisma.sHDocument.update({
      where: { id: shId },
      data: { status: 'FINALIZED' },
      include: { createdBy: { select: { id: true, email: true } } },
    });
    return this.toDto(updated);
  }

  async generatePdf(nominationId: string, shId: string): Promise<{ minioKey: string }> {
    const doc = await this.getOrThrow(nominationId, shId);
    if (doc.status === 'SENT') throw new ConflictException('Document has been sent — read-only');
    if (doc.type === 'COMMENT' || doc.type === 'OTHER') {
      throw new BadRequestException(`${doc.type} documents do not support PDF generation`);
    }

    const nomination = await this.prisma.nomination.findUnique({
      where: { id: nominationId },
      include: { shipParticular: true, opPort: true },
    });

    const context = {
      nomination: {
        correlative: nomination?.correlative?.toString() ?? '',
        vesselName: nomination?.shipParticular?.name ?? null,
        imo: nomination?.shipParticular?.imoNumber ?? null,
        voyageNumber: nomination?.voyageNumber ?? null,
        opPortName: (nomination?.opPort as { name?: string } | null)?.name ?? null,
        etaDate: nomination?.etaDate?.toISOString() ?? null,
      },
      doc: doc.data,
    };

    const buffer = await this.pdf.renderTemplate(TEMPLATE_MAP[doc.type]!, context);
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const newKey = `sgc-documents/${nominationId}/sh-xx/${doc.type.toLowerCase()}-${timestamp}.pdf`;

    if (doc.minioKey) {
      try {
        await this.storage.deleteFile(doc.minioKey);
      } catch {
        /* ignore */
      }
    }

    await this.storage.uploadFile(newKey, buffer, 'application/pdf');
    await this.prisma.sHDocument.update({
      where: { id: shId },
      data: { minioKey: newKey, pdfGeneratedAt: new Date() },
    });

    return { minioKey: newKey };
  }

  async downloadPdf(
    nominationId: string,
    shId: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const doc = await this.getOrThrow(nominationId, shId);
    if (!doc.minioKey) throw new BadRequestException('No PDF generated yet');
    const buffer = await this.storage.getFileBuffer(doc.minioKey);
    return { buffer, filename: `${doc.type}.pdf` };
  }

  async delete(nominationId: string, shId: string): Promise<void> {
    const doc = await this.getOrThrow(nominationId, shId);
    if (doc.status !== 'DRAFT') throw new ConflictException('Only DRAFT documents can be deleted');
    if (doc.minioKey) {
      try {
        await this.storage.deleteFile(doc.minioKey);
      } catch {
        /* ignore */
      }
    }
    await this.prisma.sHDocument.delete({ where: { id: shId } });
  }

  async send(
    nominationId: string,
    shId: string,
    dto: SendShDocumentInput,
    userId: string,
  ): Promise<{
    shDocument: SHDocumentDto;
    dispatch: {
      id: string;
      sentAt: string | null;
      subject: string;
      toAddresses: string[];
      ccAddresses: string[];
      bodyHtml: string | null;
    };
  }> {
    // --- Validate document ---
    const doc = await this.getOrThrow(nominationId, shId);
    if (doc.status !== 'FINALIZED') {
      throw new ConflictException('Only FINALIZED documents can be dispatched via email');
    }
    if (doc.type === 'COMMENT' || doc.type === 'OTHER') {
      throw new BadRequestException(`${doc.type} documents cannot be dispatched`);
    }
    if (!doc.minioKey) {
      throw new BadRequestException('Document has no PDF — generate it first');
    }

    // --- Build default subject from nomination ---
    const nomination = await this.prisma.nomination.findUnique({
      where: { id: nominationId },
      select: {
        correlative: true,
        branchId: true,
        branch: { select: { emails: true, contactEmails: true, centralEmails: true } },
      },
    });
    const subject = dto.subject ?? `${doc.type} — ${nomination?.correlative ?? nominationId}`;
    const ccAddresses = appendBranchCc(dto.ccAddresses, nomination?.branch);

    // Resolve user-uploaded attachments up front so a bad id / oversize aborts
    // before we flip the document to SENT.
    const userAttachments = await this.attachments.resolveForSend(dto.attachmentIds ?? []);

    // The drawer composes plain text; this is where it becomes the HTML that
    // goes on the wire, and what the dispatch row records as sent.
    const bodyHtml = dto.bodyText ? wrapPlainTextEmailBody(dto.bodyText) : null;

    // Read all bytes before taking the document's send claim. A preparation
    // failure has not contacted SMTP and must leave FINALIZED retryable.
    let pdfBuffer: Buffer;
    try {
      pdfBuffer = await this.storage.getFileBuffer(doc.minioKey);
    } catch {
      throw new InternalServerErrorException('Failed to read PDF from storage');
    }
    const dispatch = await this.prisma.shDocumentDispatch.create({
      data: {
        shDocumentId: shId,
        toAddresses: dto.toAddresses,
        ccAddresses,
        subject,
        bodyHtml,
        pdfStorageKey: doc.minioKey,
        sentById: userId,
        sentAt: null,
        error: null,
      },
    });

    let updatedDoc = doc;
    let sentAt: Date | null = null;
    try {
      await this.attachments.linkToShDocumentDispatch(dto.attachmentIds ?? [], dispatch.id);
      // Different request keys can prepare concurrently. Only one may claim
      // the unchanged finalized PDF; the loser retains a failed audit entry.
      updatedDoc = await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.sHDocument.updateMany({
          where: {
            id: shId,
            nominationId,
            status: 'FINALIZED',
            minioKey: doc.minioKey,
            updatedAt: doc.updatedAt,
          },
          data: { status: 'SENT', sentAt: new Date() },
        });
        if (claimed.count !== 1)
          throw new ConflictException('Document changed or another send already claimed it');
        return tx.sHDocument.findUniqueOrThrow({
          where: { id: shId },
          include: { createdBy: { select: { id: true, email: true } } },
        });
      });
      // Once claimed, do not restore FINALIZED on an ambiguous SMTP outcome.
      await this.email.send({
        operationalContext: { userId, branchId: nomination?.branchId ?? null },
        to: dto.toAddresses,
        cc: ccAddresses,
        subject,
        html: bodyHtml ?? '',
        attachments: [
          {
            filename: `${doc.type}.pdf`,
            content: pdfBuffer,
            contentType: 'application/pdf',
          },
          ...userAttachments,
        ],
      });
      sentAt = new Date();
      await this.prisma.shDocumentDispatch.update({
        where: { id: dispatch.id },
        data: { sentAt },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.prisma.shDocumentDispatch
        .update({ where: { id: dispatch.id }, data: { error: message } })
        .catch(() => undefined);
      throw err; // Delivery may be uncertain; the durable claim prevents a duplicate retry.
    }

    return {
      shDocument: this.toDto(updatedDoc),
      dispatch: {
        id: dispatch.id,
        sentAt: sentAt?.toISOString() ?? null,
        subject: dispatch.subject,
        toAddresses: dispatch.toAddresses,
        ccAddresses: dispatch.ccAddresses,
        bodyHtml: dispatch.bodyHtml,
      },
    };
  }

  markSent(shId: string): Promise<void> {
    return this.prisma.sHDocument
      .update({ where: { id: shId }, data: { status: 'SENT', sentAt: new Date() } })
      .then(() => undefined);
  }

  private async getOrThrow(nominationId: string, shId: string) {
    const doc = await this.prisma.sHDocument.findFirst({
      where: { id: shId, nominationId },
      include: { createdBy: { select: { id: true, email: true } } },
    });
    if (!doc) throw new NotFoundException(`SHDocument ${shId} not found`);
    return doc;
  }

  private async assertNominationExists(nominationId: string): Promise<void> {
    const n = await this.prisma.nomination.findUnique({
      where: { id: nominationId },
      select: { id: true },
    });
    if (!n) throw new NotFoundException(`Nomination ${nominationId} not found`);
  }

  private validateDataForFinalize(type: string, data: unknown): void {
    const d = data as Record<string, unknown>;
    if (type === 'SH_66A') {
      const rows = d['rows'] as unknown[];
      if (!Array.isArray(rows) || rows.length === 0)
        throw new BadRequestException('SH-66A requires at least one overtime row');
    }
    if (type === 'SH_09A') {
      if (!d['patientName'] || !d['body'])
        throw new BadRequestException('SH-09A requires patientName and body');
    }
    if (type === 'SH_28A' || type === 'SH_29A') {
      const rows = d['rows'] as unknown[];
      if (!Array.isArray(rows) || rows.length === 0)
        throw new BadRequestException(`${type} requires at least one spare parts row`);
    }
  }

  private toDto(doc: {
    id: string;
    nominationId: string;
    type: string;
    status: string;
    title: string | null;
    data: unknown;
    minioKey: string | null;
    pdfGeneratedAt: Date | null;
    sentAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    createdBy: { id: string; email: string };
  }): SHDocumentDto {
    return {
      id: doc.id,
      nominationId: doc.nominationId,
      type: doc.type as SHDocumentDto['type'],
      status: doc.status as SHDocumentDto['status'],
      title: doc.title,
      data: doc.data,
      minioKey: doc.minioKey,
      pdfGeneratedAt: doc.pdfGeneratedAt?.toISOString() ?? null,
      sentAt: doc.sentAt?.toISOString() ?? null,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
      createdBy: doc.createdBy,
    };
  }
}
