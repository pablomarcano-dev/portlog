import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service.js';
import { EmailService } from '../email/email.service.js';
import { EmailDeliveryService } from '../email/email-delivery.service.js';
import { OperationalEmailSenderService } from '../email/operational-email-sender.service.js';
import { EmailTemplateService } from '../email-templates/email-template.service.js';
import { AttachmentsService } from '../attachments/attachments.service.js';
import { PdfService } from '../pdf/pdf.service.js';
import { StorageService } from '../storage/storage.service.js';
import { NominationsService } from '../nominations/nominations.service.js';
import { DispatchService } from './dispatch.service.js';
import { GroupEmailService } from './group-email.service.js';
import { groupEmailSendSchema, type GroupEmailPlan } from '@portlog/schemas';
const url =
  process.env['TEST_GROUP_EMAIL_DATABASE_URL'] ?? process.env['TEST_TWO_FACTOR_DATABASE_URL'];
const suite = url ? describe : describe.skip;
suite('Group email — isolated PostgreSQL, JSON mail and concurrent shifts', () => {
  let db: PrismaService;
  let service: GroupEmailService;
  let delivery: EmailDeliveryService;
  let mail: EmailService;
  let userId: string;
  let nominationId: string;
  let pedrId: string;
  let branchId: string;
  let vesselId: string;
  let flagId: string;
  const groupIds: string[] = [];
  const clientIds: string[] = [];
  const suffix = randomUUID();
  const pdf = { renderSubDocument: jest.fn().mockResolvedValue(Buffer.from('%PDF-synthetic')) };
  let base: GroupEmailPlan;
  const send = (
    body: GroupEmailPlan = base,
    key = randomUUID(),
    confirmedDispatchIds: string[] = [],
  ) =>
    delivery.run(key, userId, `groups/${nominationId}`, { body, confirmedDispatchIds }, () =>
      service.send(
        nominationId,
        groupEmailSendSchema.parse({ ...body, confirmedDispatchIds }),
        userId,
      ),
    );
  beforeAll(async () => {
    const target = new URL(url!);
    if (!['localhost', '127.0.0.1'].includes(target.hostname) || !target.pathname.endsWith('_test'))
      throw new Error('Explicit isolated local test database required.');
    db = new PrismaService({ datasources: { db: { url } } });
    await db.$connect();
    userId = (
      await db.user.create({
        data: {
          email: `group-${suffix}@example.test`,
          passwordHash: 'synthetic-unused',
          role: 'ADM',
          operationalRole: 'SHIPPING_AGENT',
        },
      })
    ).id;
    branchId = (
      await db.branch.create({
        data: {
          code: `G${suffix.slice(0, 6).toUpperCase()}`,
          name: 'Synthetic Group Branch',
          emails: ['branch@example.test'],
        },
      })
    ).id;
    flagId = (
      await db.flag.create({ data: { name: `Synthetic group flag ${suffix}`, abbreviation: 'QA' } })
    ).id;
    vesselId = (
      await db.shipParticular.create({
        data: { name: 'MV GROUP QA', callSign: `G${suffix}`, flagId },
      })
    ).id;
    for (let i = 0; i < 4; i++) {
      const group = await db.emailGroup.create({
        data: {
          name: `Synthetic group ${i + 1}`,
          members: { create: [{ email: `group${i + 1}@example.test`, order: 0 }] },
        },
      });
      groupIds.push(group.id);
      const client = await db.client.create({
        data: {
          name: `Synthetic group client ${i + 1}`,
          emailGroups: { create: { slot: 'FIRST_MESSAGE', emailGroupId: group.id } },
        },
      });
      clientIds.push(client.id);
    }
    nominationId = (
      await db.nomination.create({
        data: {
          shipParticularId: vesselId,
          branchId,
          createdById: userId,
          voyageNumber: 'GROUP-QA',
          dateNominated: new Date(),
          nominationClients: {
            create: clientIds.map((clientId, i) => ({
              clientId,
              name: `Client ${i + 1}`,
              type: 'Charterer',
              messageOrder: 1,
              sortOrder: i,
            })),
          },
        },
      })
    ).id;
    pedrId = (await db.pedr.create({ data: { nominationId, createdById: userId } })).id;
    delivery = new EmailDeliveryService(db);
    const config = new ConfigService({
      OPERATIONAL_EMAIL_SENDERS_JSON: JSON.stringify({
        [`G${suffix.slice(0, 6).toUpperCase()}`]: { SHIPPING_AGENT: 'group-agent@example.test' },
      }),
    });
    mail = new EmailService(config, new OperationalEmailSenderService(config, db), delivery);
    const attachments = {
      resolveForSend: jest.fn().mockResolvedValue([]),
      linkToEmailDispatch: jest.fn().mockResolvedValue(undefined),
    } as unknown as AttachmentsService;
    const nominations = new NominationsService(db, mail, attachments, new EmailTemplateService());
    jest.spyOn(nominations, 'getComposeData').mockResolvedValue({
      subject: 'Synthetic SOF',
      bodyText: 'Saved shared source',
      toAddresses: [],
      ccAddresses: [],
      bccAddresses: [],
    });
    const dispatch = new DispatchService(
      db,
      mail,
      pdf as unknown as PdfService,
      { uploadFile: jest.fn().mockResolvedValue(undefined) } as unknown as StorageService,
      attachments,
      nominations,
    );
    service = new GroupEmailService(db, nominations, dispatch, delivery);
  });
  beforeEach(async () => {
    await db.emailDispatch.deleteMany({ where: { pedrId } });
    mail.clearSentEmails();
    pdf.renderSubDocument.mockClear();
    const options = await service.options(nominationId, { subDocType: 'OPERATIONAL_UPDATE' });
    base = {
      subDocType: 'OPERATIONAL_UPDATE',
      groupIds: [groupIds[0]!],
      mode: 'separate',
      reportKey: options.reportKey,
      routingKey: options.routingKey,
      subject: 'Operational report',
      bodyText: 'Actual activities\n\nBest Regards,\nAgent',
      sharedRemarks: 'Commercial delay',
      groupRemarks: [],
      attachmentIds: [],
    };
  });
  afterAll(async () => {
    if (!db) return;
    await db.emailDispatch.deleteMany({ where: { pedrId } });
    await db.pedr.delete({ where: { id: pedrId } });
    await db.nomination.delete({ where: { id: nominationId } });
    await db.client.deleteMany({ where: { id: { in: clientIds } } });
    await db.emailGroup.deleteMany({ where: { id: { in: groupIds } } });
    await db.shipParticular.delete({ where: { id: vesselId } });
    await db.flag.delete({ where: { id: flagId } });
    await db.branch.delete({ where: { id: branchId } });
    await db.emailSendAttempt.deleteMany({ where: { userId } });
    await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  });
  it('lists more than three assigned groups and does not infer historical success', async () => {
    const result = await service.options(nominationId, { subDocType: base.subDocType });
    expect(result.groups).toHaveLength(4);
    expect(result.groups.every((g) => g.lastSentAt === null)).toBe(true);
    expect(result.mandatoryCcAddresses).toContain('branch@example.test');
  });
  it('previews separate envelopes with replacement private remarks and no writes', async () => {
    const result = await service.preview(nominationId, {
      ...base,
      groupIds: groupIds.slice(0, 2),
      groupRemarks: [{ groupId: groupIds[1]!, remarks: 'Terminal operations only' }],
    });
    expect(result.items[0]!.toAddresses).toEqual(['group1@example.test']);
    expect(result.items[0]!.bodyText).toContain('Commercial delay');
    expect(result.items[1]!.toAddresses).toEqual(['group2@example.test']);
    expect(result.items[1]!.bodyText).toContain('Terminal operations only');
    expect(result.items[1]!.bodyText).not.toContain('Commercial delay');
    expect(await db.emailDispatch.count({ where: { pedrId } })).toBe(0);
    expect(mail.sentEmails).toHaveLength(0);
  });
  it('sends one isolated email with its institutional copy and records actual recipients', async () => {
    await send();
    expect(mail.sentEmails).toHaveLength(1);
    expect(mail.sentEmails[0]).toMatchObject({
      from: 'group-agent@example.test',
      to: ['group1@example.test'],
      cc: ['branch@example.test'],
    });
    const row = await db.emailDispatch.findFirstOrThrow({ where: { pedrId } });
    expect(row.groupDeliveryState).toBe('SENT');
    expect(row.sentAt).not.toBeNull();
    expect(row.groupIds).toEqual(base.groupIds);
    expect(row.generatedPdfExpected).toBe(false);
  });
  it('explicitly combines selected groups with identical remarks only', async () => {
    await send({ ...base, mode: 'combined', groupIds: groupIds.slice(0, 2) });
    expect(mail.sentEmails[0]!.to).toEqual(['group1@example.test', 'group2@example.test']);
    expect(mail.sentEmails).toHaveLength(1);
  });
  it('rejects combined private variants before reserving or sending', async () => {
    await expect(
      send({
        ...base,
        mode: 'combined',
        groupIds: groupIds.slice(0, 2),
        groupRemarks: [{ groupId: groupIds[1]!, remarks: 'Terminal only' }],
      }),
    ).rejects.toThrow('Different private remarks');
    expect(await db.emailDispatch.count({ where: { pedrId } })).toBe(0);
  });
  it('rejects unassigned groups and stale operational report versions', async () => {
    await expect(send({ ...base, groupIds: ['unassigned'] })).rejects.toThrow('currently assigned');
    await expect(send({ ...base, reportKey: 'f'.repeat(64) })).rejects.toThrow(
      'Operational data changed',
    );
    expect(mail.sentEmails).toHaveLength(0);
  });
  it('requires reviewing recipients again after their membership changes', async () => {
    const member = await db.emailGroupMember.create({
      data: { emailGroupId: groupIds[0]!, email: 'new-member@example.test', order: 1 },
    });
    try {
      await expect(send()).rejects.toThrow('Assigned recipients changed');
      expect(mail.sentEmails).toHaveLength(0);
    } finally {
      await db.emailGroupMember.delete({ where: { id: member.id } });
    }
  });
  it('rejects unrelated staged attachments before creating an attempt record', async () => {
    const other = await db.user.create({
      data: {
        email: `unrelated-${suffix}@example.test`,
        passwordHash: 'synthetic-unused',
        role: 'ADM',
      },
    });
    const file = await db.emailAttachment.create({
      data: {
        filename: 'synthetic.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 12,
        minioKey: `unused/${suffix}`,
        uploadedById: other.id,
      },
    });
    try {
      await expect(send({ ...base, attachmentIds: [file.id] })).rejects.toThrow(
        'outside this nomination branch',
      );
      expect(await db.emailDispatch.count({ where: { pedrId } })).toBe(0);
      expect(mail.sentEmails).toHaveLength(0);
    } finally {
      await db.emailAttachment.delete({ where: { id: file.id } });
      await db.user.delete({ where: { id: other.id } });
    }
  });
  it('rejects arbitrary activity keys instead of letting them bypass a repeat warning', async () => {
    await expect(send({ ...base, sofSubjectActivityId: 'invented' })).rejects.toThrow(
      'only for SOF',
    );
    await expect(
      service.options(nominationId, { subDocType: 'SOF', sofSubjectActivityId: 'invented' }),
    ).rejects.toThrow('active SOF');
    expect(mail.sentEmails).toHaveLength(0);
  });
  it('does not bypass repeat detection by changing the subject or note', async () => {
    await send();
    const preview = await service.preview(nominationId, {
      ...base,
      subject: 'Edited title',
      sharedRemarks: 'Corrected note',
    });
    const duplicate = preview.items[0]!.duplicates[0]!;
    expect(duplicate.groupId).toBe(groupIds[0]);
    await expect(send({ ...base, subject: 'Edited title' })).rejects.toThrow('already sent');
    expect(mail.sentEmails).toHaveLength(1);
    await send({ ...base, subject: 'Correction' }, randomUUID(), [duplicate.dispatchId]);
    expect(mail.sentEmails).toHaveLength(2);
  });
  it('serializes simultaneous shifts, reserving only one same-group report', async () => {
    const results = await Promise.allSettled([send(), send()]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(mail.sentEmails).toHaveLength(1);
    expect(await db.emailDispatch.count({ where: { pedrId } })).toBe(1);
  });
  it('replays a lost HTTP response through the same request without SMTP again', async () => {
    const id = randomUUID();
    await send(base, id);
    await send(base, id);
    expect(mail.sentEmails).toHaveLength(1);
  });
  it('retains success in another group when delivery becomes uncertain', async () => {
    await send();
    const second = { ...base, groupIds: [groupIds[1]!] };
    jest.spyOn(mail, 'send').mockImplementationOnce(async () => {
      await delivery.beforeSend();
      throw new Error('Synthetic SMTP timeout');
    });
    await expect(send(second)).rejects.toThrow('unconfirmed');
    await expect(send(second)).rejects.toThrow('unconfirmed');
    const rows = await db.emailDispatch.findMany({ where: { pedrId } });
    expect(rows.map((r) => r.groupDeliveryState).sort()).toEqual(['SENT', 'UNCERTAIN']);
    expect(mail.sentEmails).toHaveLength(1);
    const options = await service.options(nominationId, { subDocType: base.subDocType });
    expect(options.groups[0]!.lastSentAt).not.toBeNull();
    expect(options.groups[1]!.lastSentAt).toBeNull();
  });
  it.each(['SOF', 'SOF_INTERIM'] as const)(
    'preserves %s attachment policy and per-group body',
    async (subDocType) => {
      const options = await service.options(nominationId, { subDocType });
      await send({
        ...base,
        subDocType,
        reportKey: options.reportKey,
        sharedRemarks: 'Private group note',
      });
      const row = await db.emailDispatch.findFirstOrThrow({ where: { pedrId } });
      expect(row.generatedPdfExpected).toBe(subDocType === 'SOF');
      expect(mail.sentEmails[0]!.html).toContain('Private group note');
      if (subDocType === 'SOF') {
        expect(pdf.renderSubDocument).toHaveBeenCalledWith(
          'SOF',
          expect.objectContaining({ sofBody: expect.stringContaining('Private group note') }),
        );
        expect(mail.sentEmails[0]!.attachmentFilenames).toHaveLength(1);
      } else expect(mail.sentEmails[0]!.attachmentFilenames).toHaveLength(0);
    },
  );
  it.each(['OPERATIONAL_UPDATE', 'SOF_INTERIM', 'SOF'] as const)(
    'retains the original SMTP421 error through the %s dispatch path without replay',
    async (subDocType) => {
      const options = await service.options(nominationId, { subDocType });
      const body = { ...base, subDocType, reportKey: options.reportKey };
      const key = randomUUID();
      const error = new Error('421 4.7.0 synthetic server: too many errors');
      const smtp = jest.spyOn(mail, 'send').mockImplementationOnce(async () => {
        await delivery.beforeSend();
        throw error;
      });
      const before = smtp.mock.calls.length;
      await expect(send(body, key)).rejects.toThrow('unconfirmed');
      expect(await db.emailDispatch.findFirstOrThrow({ where: { pedrId } })).toMatchObject({
        groupDeliveryState: 'UNCERTAIN',
        error: error.message,
        sentAt: null,
      });
      expect(await db.emailSendAttempt.findUniqueOrThrow({ where: { id: key } })).toMatchObject({
        state: 'UNCERTAIN',
        error: error.message,
      });
      await expect(send(body, key)).rejects.toThrow('unconfirmed');
      await expect(send(body)).rejects.toThrow('unconfirmed');
      expect(smtp.mock.calls.length - before).toBe(1);
    },
  );
  it('previews and sends isolated notes above the uppercase PLC signature', async () => {
    const signature = 'BEST REGARDS\nSigned-in Agent\nPLC\nDuty: branch@example.test';
    const body = {
      ...base,
      bodyText: `Actual activities\n\n${signature}`,
      groupRemarks: [{ groupId: groupIds[0]!, remarks: 'Terminal private' }],
    };
    const preview = await service.preview(nominationId, body);
    expect(preview.items[0]!.bodyText).toContain(`Terminal private\n\n${signature}`);
    expect(preview.items[0]!.bodyText).not.toContain('Commercial delay');
    await send(body);
    const html = mail.sentEmails[0]!.html!;
    expect(html.indexOf('Terminal private')).toBeLessThan(html.indexOf('BEST REGARDS'));
    expect(html).toContain('Signed-in Agent');
    expect(html).toContain('branch@example.test');
    expect(html).not.toContain('Commercial delay');
  });
  it('keeps one SOF revision when the same report reaches another group', async () => {
    const subDocType = 'SOF';
    const options = await service.options(nominationId, { subDocType });
    const body = {
      ...base,
      subDocType,
      reportKey: options.reportKey,
      routingKey: options.routingKey,
    } as GroupEmailPlan;
    await send(body);
    await send({ ...body, groupIds: [groupIds[1]!] });
    expect(pdf.renderSubDocument).toHaveBeenCalledTimes(2);
    for (const [, data] of pdf.renderSubDocument.mock.calls)
      expect(data).toMatchObject({ revisionNumber: 1, revisionLabel: 'Original' });
  });
  it('allows safe retry after a known PDF failure before SMTP', async () => {
    const subDocType = 'SOF';
    const options = await service.options(nominationId, { subDocType });
    const body = { ...base, subDocType, reportKey: options.reportKey } as GroupEmailPlan;
    pdf.renderSubDocument.mockRejectedValueOnce(new Error('Synthetic PDF failure'));
    await expect(send(body)).rejects.toThrow('PDF generation failed');
    expect(await db.emailDispatch.findFirstOrThrow({ where: { pedrId } })).toMatchObject({
      groupDeliveryState: 'FAILED',
      error: 'PDF generation failed',
      sentAt: null,
    });
    await send(body);
    expect(mail.sentEmails).toHaveLength(1);
  });
});
