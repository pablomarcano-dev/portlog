import { ConfigService } from '@nestjs/config';
import { ForbiddenException } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import { EmailService } from './email.service.js';
import { OperationalEmailSenderService } from './operational-email-sender.service.js';

// Exercise the SMTP configuration path without creating sockets or delivering mail.
jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));

const settings = {
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'general@example.test',
  SMTP_PASSWORD: 'general-fixture',
  SMTP_FROM: 'general@example.test',
  BRANCH_SMTP_USER: 'service@example.test',
  BRANCH_SMTP_PASSWORD: 'service-fixture',
  BRANCH_SMTP_FROM_JSON: JSON.stringify({ ABC: 'abc@example.test', DEF: 'def@example.test' }),
  OPERATIONAL_EMAIL_SENDERS_JSON: '',
};
const message = { to: ['recipient@example.test'], subject: 'Test', html: 'Test' };
const context = { userId: 'agent', branchId: 'abc' };

function setup(overrides: Partial<typeof settings> = {}) {
  const config = new ConfigService({ ...settings, ...overrides });
  const user = {
    role: 'OPS',
    operationalRole: null as string | null,
    isActive: true,
    branchId: 'abc',
    branchAssignments: [{ branchId: 'def' }, { branchId: 'ghi' }],
  };
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue(user) },
    branch: {
      findUnique: jest.fn(({ where }) => Promise.resolve({ code: where.id.toUpperCase() })),
    },
  };
  const primary = jest.fn().mockResolvedValue({});
  const secondary = jest.fn().mockResolvedValue({});
  (createTransport as jest.Mock).mockImplementation(({ auth }) => {
    if (auth.user === settings.SMTP_USER && auth.pass === settings.SMTP_PASSWORD) {
      return { sendMail: primary };
    }
    if (auth.user === settings.BRANCH_SMTP_USER && auth.pass === settings.BRANCH_SMTP_PASSWORD) {
      return { sendMail: secondary };
    }
    throw new Error('Unexpected SMTP account');
  });
  const resolver = new OperationalEmailSenderService(config, prisma as never);
  const mail = new EmailService(config, resolver);
  return { mail, user, primary, secondary };
}

describe('branch SMTP transport selection', () => {
  beforeEach(() => {
    jest.replaceProperty(process.env, 'NODE_ENV', 'production');
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('routes by the authorized record branch even without a position, with no Reply-To', async () => {
    const { mail, primary, secondary, user } = setup();
    await mail.send({ ...message, operationalContext: context });
    user.operationalRole = 'SUPERVISOR';
    await mail.send({ ...message, operationalContext: { ...context, branchId: 'def' } });
    expect(createTransport).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ requireTLS: true }),
    );
    expect(secondary).toHaveBeenCalledTimes(2);
    expect(secondary.mock.calls[0][0].from).toBe('abc@example.test');
    expect(secondary.mock.calls[1][0].from).toBe('def@example.test');
    for (const [payload] of secondary.mock.calls) expect(payload).not.toHaveProperty('replyTo');
    expect(primary).not.toHaveBeenCalled();
  });

  it('keeps system mail, unassigned records and authorized unlisted branches on the primary', async () => {
    const { mail, primary, secondary } = setup();
    await mail.send(message);
    for (const branchId of [null, 'ghi']) {
      await mail.send({ ...message, operationalContext: { ...context, branchId } });
    }
    expect(primary).toHaveBeenCalledTimes(3);
    for (const [payload] of primary.mock.calls) {
      expect(payload.from).toBe(settings.SMTP_FROM);
      expect(payload).not.toHaveProperty('replyTo');
    }
    expect(secondary).not.toHaveBeenCalled();
  });

  it('does not bypass branch access checks or user deactivation on either route', async () => {
    const { mail, primary, secondary, user } = setup();
    user.branchAssignments = [];
    for (const branchId of ['def', 'ghi']) {
      await expect(
        mail.send({ ...message, operationalContext: { ...context, branchId } }),
      ).rejects.toThrow(ForbiddenException);
    }
    user.isActive = false;
    await expect(
      mail.send({ ...message, operationalContext: { ...context, branchId: null } }),
    ).rejects.toThrow(ForbiddenException);
    await expect(mail.send({ ...message, operationalContext: context })).rejects.toThrow(
      ForbiddenException,
    );
    expect(primary).not.toHaveBeenCalled();
    expect(secondary).not.toHaveBeenCalled();
  });

  it('propagates a branch SMTP failure without resending from the primary', async () => {
    const { mail, primary, secondary } = setup();
    secondary.mockRejectedValueOnce(new Error('Sender rejected'));
    await expect(mail.send({ ...message, operationalContext: context })).rejects.toThrow(
      'Sender rejected',
    );
    expect(secondary).toHaveBeenCalledTimes(1);
    expect(primary).not.toHaveBeenCalled();
  });

  it.each([
    { BRANCH_SMTP_USER: '' },
    { BRANCH_SMTP_PASSWORD: '' },
    { BRANCH_SMTP_FROM_JSON: '' },
    { BRANCH_SMTP_FROM_JSON: '{}' },
    { BRANCH_SMTP_FROM_JSON: '{"ABC":"invalid"}' },
    { OPERATIONAL_EMAIL_SENDERS_JSON: '{"ABC":{"SUPERVISOR":"other@example.test"}}' },
  ])('rejects an incomplete, invalid or conflicting configuration %#', (overrides) => {
    expect(() => setup(overrides)).toThrow();
  });
});
