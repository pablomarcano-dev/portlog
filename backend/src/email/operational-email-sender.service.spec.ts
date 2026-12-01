import { ConfigService } from '@nestjs/config';
import { EmailService } from './email.service.js';
import { OperationalEmailSenderService } from './operational-email-sender.service.js';

const mapping = {
  PLC: {
    SHIPPING_AGENT: 'agents@example.test',
    SUPERVISOR: 'supervisor@example.test',
    BRANCH_MANAGER: 'manager@example.test',
  },
  MBO: { SUPERVISOR: 'mbo-supervisor@example.test' },
};
const context = { userId: 'personal-user', branchId: 'plc-id' };
const message = { to: ['recipient@example.test'], subject: 'Synthetic test only', html: 'QA' };

describe('operational sender selection with JSON mail only', () => {
  let user: {
    role: 'OPS' | 'FLT' | 'ADM';
    operationalRole: string | null;
    isActive: boolean;
    branchId: string | null;
    branchAssignments: { branchId: string }[];
    email: string;
  };
  let prisma: { user: { findUnique: jest.Mock }; branch: { findUnique: jest.Mock } };
  let delivery: { beforeSend: jest.Mock; accepted: jest.Mock };
  beforeEach(() => {
    user = {
      role: 'OPS',
      operationalRole: 'SHIPPING_AGENT',
      isActive: true,
      branchId: 'plc-id',
      branchAssignments: [],
      email: 'personal@example.test',
    };
    prisma = {
      user: { findUnique: jest.fn(async () => user) },
      branch: {
        findUnique: jest.fn(async ({ where }) => ({ code: where.id === 'plc-id' ? 'PLC' : 'MBO' })),
      },
    };
    delivery = { beforeSend: jest.fn(), accepted: jest.fn() };
  });
  function setup(raw: string | undefined = JSON.stringify(mapping)) {
    const config = new ConfigService({
      SMTP_FROM: 'authentication@example.test',
      OPERATIONAL_EMAIL_SENDERS_JSON: raw,
    });
    const resolver = new OperationalEmailSenderService(config, prisma as never);
    return { resolver, mail: new EmailService(config, resolver, delivery as never) };
  }

  it.each([
    ['SHIPPING_AGENT', 'agents@example.test'],
    ['SUPERVISOR', 'supervisor@example.test'],
    ['BRANCH_MANAGER', 'manager@example.test'],
  ])(
    'sends %s from its approved branch mailbox, without using login email',
    async (position, from) => {
      user.operationalRole = position;
      const { mail } = setup();
      await mail.send({ ...message, operationalContext: context });
      expect(mail.sentEmails[0]).toMatchObject({ from, to: message.to });
      expect(delivery.beforeSend).toHaveBeenCalledTimes(1);
      expect(delivery.accepted).toHaveBeenCalledTimes(1);
    },
  );

  it('uses the current database position after it changes, without trusting a login snapshot', async () => {
    const { resolver } = setup();
    expect(await resolver.resolve(context)).toBe('agents@example.test');
    user.operationalRole = 'SUPERVISOR';
    expect(await resolver.resolve(context)).toBe('supervisor@example.test');
    expect(prisma.user.findUnique).toHaveBeenCalledTimes(2);
  });

  it('uses an authorized additional record branch instead of the primary branch', async () => {
    user.operationalRole = 'SUPERVISOR';
    user.branchAssignments = [{ branchId: 'mbo-id' }];
    const { resolver } = setup();
    expect(await resolver.resolve({ ...context, branchId: 'mbo-id' })).toBe(
      'mbo-supervisor@example.test',
    );
  });

  it('does not grant national access from a management position', async () => {
    user.operationalRole = 'SENIOR_FLEET_MANAGER';
    const { mail } = setup();
    await expect(
      mail.send({ ...message, operationalContext: { ...context, branchId: 'mbo-id' } }),
    ).rejects.toThrow('authorized record branch');
    expect(delivery.beforeSend).not.toHaveBeenCalled();
    expect(mail.sentEmails).toEqual([]);
  });

  it.each(['ADM', 'FLT'] as const)(
    'retains explicit %s management scope with a configured position',
    async (role) => {
      user.role = role;
      user.operationalRole = 'SUPERVISOR';
      const { resolver } = setup();
      expect(await resolver.resolve({ ...context, branchId: 'mbo-id' })).toBe(
        'mbo-supervisor@example.test',
      );
    },
  );

  it('blocks an inactive user before invoking SMTP', async () => {
    user.isActive = false;
    const { mail } = setup();
    await expect(mail.send({ ...message, operationalContext: context })).rejects.toThrow(
      'active personal account',
    );
    expect(delivery.beforeSend).not.toHaveBeenCalled();
  });

  it.each([null, 'BRANCH_ADMINISTRATOR'])(
    'blocks an unconfigured position %s instead of using the global test sender',
    async (position) => {
      user.operationalRole = position;
      const { mail } = setup();
      await expect(mail.send({ ...message, operationalContext: context })).rejects.toThrow(
        'No operational sender',
      );
      expect(delivery.beforeSend).not.toHaveBeenCalled();
      expect(mail.sentEmails).toEqual([]);
    },
  );

  it('requires a record branch with the map enabled', async () => {
    const { resolver } = setup();
    await expect(resolver.resolve({ ...context, branchId: null })).rejects.toThrow(
      'assigned record branch',
    );
  });

  it('does not fall back to SMTP_FROM for an authorized branch missing from the map', async () => {
    user.branchAssignments = [{ branchId: 'lgr-id' }];
    prisma.branch.findUnique.mockResolvedValue({ code: 'LGR' });
    const { mail } = setup();
    await expect(
      mail.send({ ...message, operationalContext: { ...context, branchId: 'lgr-id' } }),
    ).rejects.toThrow('No operational sender');
    expect(delivery.beforeSend).not.toHaveBeenCalled();
  });

  it('keeps authentication and credential mail on SMTP_FROM even when operational mapping is enabled', async () => {
    const { mail } = setup();
    await mail.send(message);
    expect(mail.sentEmails[0]?.from).toBe('authentication@example.test');
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('retains existing sender behavior with blank mapping configuration', async () => {
    const { mail } = setup('');
    await mail.send({ ...message, operationalContext: context });
    expect(mail.sentEmails[0]?.from).toBe('authentication@example.test');
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it.each([
    'secret-invalid-json',
    '{}',
    '{"PLC":{}}',
    '{"PLC":{"CAPTAIN":"test@example.test"}}',
    '{"PLC":{"SHIPPING_AGENT":"Name <test@example.test>"}}',
    '{"PLC":{"SHIPPING_AGENT":"test@example.test\\r\\nBcc: other@example.test"}}',
  ])('rejects invalid sender configuration before startup without exposing it', (raw) => {
    expect(() => setup(raw)).toThrow(/^OPERATIONAL_EMAIL_SENDERS_JSON must map/);
    try {
      setup(raw);
    } catch (error) {
      expect(String(error)).not.toContain(raw);
    }
  });
});
