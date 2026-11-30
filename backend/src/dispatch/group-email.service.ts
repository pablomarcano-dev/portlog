import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  sendSubDocumentSchema,
  sendNominationEmailSchema,
  appendGroupRemarks,
  type GroupEmailOptionsQuery,
  type GroupEmailPlan,
  type GroupEmailSend,
} from '@portlog/schemas';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { NominationsService } from '../nominations/nominations.service.js';
import { DispatchService } from './dispatch.service.js';
import { EmailDeliveryService } from '../email/email-delivery.service.js';
import {
  alwaysCopyEmails,
  NOMINATION_ROUTING_SELECT,
  uniqueEnvelope,
} from '../nominations/nomination-routing.js';
import { appendBranchCc, dedupeEmails } from '../email/email-address.util.js';
import { wrapPlainTextEmailBody } from '../email/email-body.util.js';

@Injectable()
export class GroupEmailService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly nominations: NominationsService,
    private readonly dispatch: DispatchService,
    private readonly delivery: EmailDeliveryService,
  ) {}

  private async context(id: string, query: GroupEmailOptionsQuery) {
    if (query.sofSubjectActivityId) {
      if (query.subDocType !== 'SOF' && query.subDocType !== 'SOF_INTERIM')
        throw new BadRequestException('Activity subjects are available only for SOF messages.');
      const activity = await this.prisma.sofSubjectActivity.findUnique({
        where: { id: query.sofSubjectActivityId },
      });
      if (!activity?.active)
        throw new BadRequestException('Choose an active SOF subject activity.');
    }
    const [context, nomination] = await Promise.all([
      this.nominations.clientEmailContext(id),
      this.prisma.nomination.findUnique({
        where: { id },
        select: {
          updatedAt: true,
          branchId: true,
          ...NOMINATION_ROUTING_SELECT,
          branch: { select: { emails: true, contactEmails: true, centralEmails: true } },
          sofTimesheet: {
            select: {
              updatedAt: true,
              entries: { orderBy: { order: 'asc' }, select: { id: true, updatedAt: true } },
            },
          },
          pedr: { select: { id: true, etaRecord: { select: { updatedAt: true } } } },
        },
      }),
    ]);
    if (!nomination?.pedr) throw new NotFoundException('Nomination PEDR not found.');
    const ids = [...new Set(context.messageGroups.map((g) => g.id))];
    const records = await this.prisma.emailGroup.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        name: true,
        members: { orderBy: { order: 'asc' }, select: { email: true } },
      },
    });
    const groups = ids.flatMap((id) => {
      const record = records.find((g) => g.id === id);
      return record
        ? [
            {
              id,
              name: record.name,
              labels: context.messageGroups
                .filter((g) => g.id === id)
                .map((g) => `${g.messageOrder} · ${g.clientName}`),
              addresses: dedupeEmails(record.members.map((m) => m.email)),
            },
          ]
        : [];
    });
    // Draft wall-clock/subject/remarks changes do not hide a repeat of the same
    // saved operational report. A saved source change creates a new report.
    const reportKey = createHash('sha256')
      .update(
        JSON.stringify({
          type: query.subDocType,
          activity: query.sofSubjectActivityId ?? null,
          nomination: nomination.updatedAt,
          sof: nomination.sofTimesheet,
          eta: nomination.pedr.etaRecord,
        }),
      )
      .digest('hex');
    const mandatoryCcAddresses = dedupeEmails(
      appendBranchCc(alwaysCopyEmails(nomination), nomination.branch),
    );
    const routingKey = createHash('sha256')
      .update(JSON.stringify({ groups, mandatoryCcAddresses }))
      .digest('hex');
    return { nomination, groups, reportKey, routingKey, mandatoryCcAddresses };
  }

  async options(id: string, query: GroupEmailOptionsQuery) {
    const ctx = await this.context(id, query);
    const groups = await Promise.all(
      ctx.groups.map(async (group) => {
        const last = await this.prisma.emailDispatch.findFirst({
          where: {
            pedrId: ctx.nomination.pedr!.id,
            groupIds: { has: group.id },
            sentAt: { not: null },
            groupDeliveryState: 'SENT',
          },
          orderBy: { sentAt: 'desc' },
          select: { sentAt: true },
        });
        return { ...group, lastSentAt: last?.sentAt?.toISOString() ?? null };
      }),
    );
    return {
      reportKey: ctx.reportKey,
      routingKey: ctx.routingKey,
      mandatoryCcAddresses: ctx.mandatoryCcAddresses,
      groups,
    };
  }

  private plans(ctx: Awaited<ReturnType<GroupEmailService['context']>>, body: GroupEmailPlan) {
    if (ctx.reportKey !== body.reportKey)
      throw new ConflictException(
        'Operational data changed. Reload the report and review the draft before sending.',
      );
    if (ctx.routingKey !== body.routingKey)
      throw new ConflictException(
        'Assigned recipients changed. Reload the groups and review the new recipients before sending.',
      );
    const selected = body.groupIds.map((id) => {
      const group = ctx.groups.find((g) => g.id === id);
      if (!group?.addresses.length)
        throw new BadRequestException(
          'Select a non-empty group currently assigned to this nomination.',
        );
      return group;
    });
    const variants = selected.map(
      (group) =>
        body.groupRemarks.find((r) => r.groupId === group.id)?.remarks ?? body.sharedRemarks,
    );
    if (body.mode === 'combined' && new Set(variants.map((v) => v.trim())).size > 1)
      throw new BadRequestException(
        'Different private remarks require separate emails. Use the same remarks for every combined group.',
      );
    const batches = body.mode === 'combined' ? [selected] : selected.map((g) => [g]);
    return batches.map((groups) => ({
      groupIds: groups.map((g) => g.id),
      ...uniqueEnvelope(
        groups.flatMap((g) => g.addresses),
        ctx.mandatoryCcAddresses,
        [],
      ),
      bodyText: appendGroupRemarks(
        body.bodyText,
        body.groupRemarks.find((r) => r.groupId === groups[0]!.id)?.remarks ?? body.sharedRemarks,
      ),
    }));
  }

  private async duplicates(
    db: Pick<Prisma.TransactionClient, 'emailDispatch'>,
    pedrId: string,
    reportKey: string,
    groupIds: string[],
  ) {
    const rows = await db.emailDispatch.findMany({
      where: {
        pedrId,
        groupReportKey: reportKey,
        groupIds: { hasSome: groupIds },
        groupDeliveryState: 'SENT',
        sentAt: { not: null },
      },
      orderBy: { sentAt: 'desc' },
      select: { id: true, groupIds: true, sentAt: true },
    });
    return groupIds.flatMap((groupId) => {
      const row = rows.find((r) => r.groupIds.includes(groupId));
      return row?.sentAt ? [{ groupId, dispatchId: row.id, sentAt: row.sentAt.toISOString() }] : [];
    });
  }

  async preview(id: string, body: GroupEmailPlan) {
    const ctx = await this.context(id, body);
    return {
      items: await Promise.all(
        this.plans(ctx, body).map(async (plan) => ({
          ...plan,
          duplicates: await this.duplicates(
            this.prisma,
            ctx.nomination.pedr!.id,
            body.reportKey,
            plan.groupIds,
          ),
        })),
      ),
    };
  }

  private async checkAttachments(ids: string[], branchId: string | null, userId: string) {
    if (!ids.length) return;
    const rows = await this.prisma.emailAttachment.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        uploadedById: true,
        emailDispatch: {
          select: { pedr: { select: { nomination: { select: { branchId: true } } } } },
        },
        shDocumentDispatch: {
          select: { shDocument: { select: { nomination: { select: { branchId: true } } } } },
        },
        serviceRequest: { select: { branchId: true } },
        serviceRequestReceipt: { select: { branchId: true } },
        serviceRequestDispatch: { select: { serviceRequest: { select: { branchId: true } } } },
        terminalPort: { select: { branchId: true } },
      },
    });
    if (rows.length !== new Set(ids).size)
      throw new BadRequestException('One or more attachments no longer exist.');
    for (const row of rows) {
      const branches = [
        row.emailDispatch?.pedr.nomination.branchId,
        row.shDocumentDispatch?.shDocument.nomination.branchId,
        row.serviceRequest?.branchId,
        row.serviceRequestReceipt?.branchId,
        row.serviceRequestDispatch?.serviceRequest.branchId,
        row.terminalPort?.branchId,
      ].filter((v): v is string => typeof v === 'string');
      if (branches.length ? !branchId || !branches.includes(branchId) : row.uploadedById !== userId)
        throw new ForbiddenException(
          'Attachment is outside this nomination branch or your staged uploads.',
        );
    }
  }

  async send(id: string, body: GroupEmailSend, userId: string) {
    const ctx = await this.context(id, body);
    const plans = this.plans(ctx, body);
    if (plans.length !== 1)
      throw new BadRequestException('Use one independent delivery request per email.');
    const plan = plans[0]!;
    const pedrId = ctx.nomination.pedr!.id;
    await this.checkAttachments(body.attachmentIds ?? [], ctx.nomination.branchId, userId);
    // Short DB-only lock: reserve one durable dispatch before SMTP, so two
    // shifts cannot both pass the duplicate check. Never hold a DB lock on mail I/O.
    const reserved = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}), hashtext(${body.reportKey}))`;
      const pending = await tx.emailDispatch.findFirst({
        where: {
          pedrId,
          groupReportKey: body.reportKey,
          groupIds: { hasSome: plan.groupIds },
          groupDeliveryState: { in: ['PREPARING', 'UNCERTAIN'] },
        },
      });
      if (pending)
        throw new ConflictException(
          'A selected group has an unconfirmed delivery. Check dispatch history and reconcile it before sending again.',
        );
      const duplicates = await this.duplicates(tx, pedrId, body.reportKey, plan.groupIds);
      if (duplicates.some((d) => !body.confirmedDispatchIds.includes(d.dispatchId)))
        throw new ConflictException(
          'This report was already sent to a selected group. Review its last send and explicitly confirm resending.',
        );
      return tx.emailDispatch.create({
        data: {
          pedrId,
          subDocType: body.subDocType,
          subject: body.subject,
          bodyHtml: wrapPlainTextEmailBody(plan.bodyText),
          toAddresses: plan.toAddresses,
          ccAddresses: plan.ccAddresses,
          bccAddresses: [],
          sentById: userId,
          groupIds: plan.groupIds,
          groupReportKey: body.reportKey,
          groupDeliveryState: 'PREPARING',
          generatedPdfExpected: body.subDocType === 'SOF' || body.subDocType === 'ETA_ETB',
        },
      });
    });
    try {
      const envelope = {
        subDocType: body.subDocType,
        subject: body.subject,
        bodyText: plan.bodyText,
        toAddresses: plan.toAddresses,
        ccAddresses: plan.ccAddresses,
        bccAddresses: [],
        attachmentIds: body.attachmentIds,
      };
      const receipt =
        body.subDocType === 'SOF' ||
        body.subDocType === 'SOF_INTERIM' ||
        body.subDocType === 'ETA_ETB'
          ? await this.dispatch.sendSubDocument(
              pedrId,
              sendSubDocumentSchema.parse({
                ...envelope,
                extraData: body.extraData,
                sofSubjectActivityId: body.sofSubjectActivityId,
              }),
              userId,
              reserved.id,
            )
          : await this.nominations.sendEmail(
              id,
              sendNominationEmailSchema.parse(envelope),
              userId,
              reserved.id,
            );
      if (!receipt.sentAt)
        throw new ConflictException('Delivery is unconfirmed. Reconcile this attempt.');
      return await this.prisma.emailDispatch.update({
        where: { id: reserved.id },
        data: { groupDeliveryState: 'SENT' },
      });
    } catch (error) {
      await this.prisma.emailDispatch
        .update({
          where: { id: reserved.id },
          data: {
            groupDeliveryState: this.delivery.hasStarted() ? 'UNCERTAIN' : 'FAILED',
            error: error instanceof Error ? error.message : String(error),
          },
        })
        .catch(() => undefined);
      throw error;
    }
  }
}
