import { UsersService } from './users.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { EmailService } from '../email/email.service';

describe('individual users sharing a mailbox', () => {
  const setup = () => {
    const prisma = {
      user: {
        findMany: jest.fn().mockResolvedValue([{ id: 'one', username: 'agent-one' }]),
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest
          .fn()
          .mockResolvedValue({ id: 'two', username: 'agent-two', email: 'plc@example.test' }),
        count: jest.fn().mockResolvedValue(2),
        update: jest.fn(),
      },
      branch: { count: jest.fn().mockResolvedValue(1) },
    };
    const service = new UsersService(prisma as unknown as PrismaService, {} as EmailService);
    return { prisma, service };
  };
  it('creates a distinct personal account with the existing shared address', async () => {
    const { prisma, service } = setup();
    await expect(
      service.create({
        email: 'PLC@example.test',
        username: 'agent-two',
        password: 'Synthetic-Only-2026!',
        role: 'OPS',
      }),
    ).resolves.toMatchObject({ username: 'agent-two', email: 'plc@example.test' });
    expect(prisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: 'plc@example.test',
          username: 'agent-two',
          role: 'OPS',
        }),
      }),
    );
  });
  it('requires upgrading a legacy email-only account before sharing its mailbox', async () => {
    const { prisma, service } = setup();
    prisma.user.findMany.mockResolvedValue([{ id: 'one', username: null as unknown as string }]);
    await expect(
      service.create({
        email: 'plc@example.test',
        username: 'agent-two',
        password: 'Synthetic-Only-2026!',
        role: 'OPS',
      }),
    ).rejects.toThrow('Assign a username');
    expect(prisma.user.create).not.toHaveBeenCalled();
  });
  it('never resolves an ambiguous mailbox to an arbitrary person', async () => {
    const { prisma, service } = setup();
    prisma.user.findMany.mockResolvedValue([
      { id: 'one', username: 'one' },
      { id: 'two', username: 'two' },
    ]);
    await expect(service.findByEmail('PLC@example.test')).resolves.toBeNull();
  });
  it('cannot clear the username of a shared-mailbox account', async () => {
    const { prisma, service } = setup();
    prisma.user.findUnique.mockResolvedValue({ id: 'one', email: 'plc@example.test' } as never);
    await expect(service.update('one', { username: null })).rejects.toThrow(
      'retain its personal username',
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});
