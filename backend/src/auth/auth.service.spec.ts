import { Test, TestingModule } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { EmailTwoFactorService } from './email-two-factor.service.js';
import { AuthService } from './auth.service.js';
import { UsersService } from '../users/users.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import * as bcrypt from 'bcrypt';

// ---------------------------------------------------------------------------
// Minimal mocks
// ---------------------------------------------------------------------------

const mockUser = {
  id: 'user-cuid-1',
  email: 'ops@portlog.test',
  role: 'OPS' as const,
  isActive: true,
  branchId: 'plc',
  branch: { id: 'plc', name: 'Puerto La Cruz', code: 'PLC' },
  branchAssignments: [],
  createdAt: new Date(),
  updatedAt: new Date(),
  lastLoginAt: null,
};

const mockRefreshToken = {
  id: 'rt-cuid-1',
  userId: mockUser.id,
  tokenHash: 'somehash',
  expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  revokedAt: null,
  createdAt: new Date(),
  userAgent: 'jest',
  ip: '127.0.0.1',
  user: mockUser,
};

const mockPrisma = {
  user: {
    findUnique: jest.fn(),
    findMany: jest.fn(async () => {
      const user = await mockPrisma.user.findUnique();
      return user ? [user] : [];
    }),
    update: jest.fn(),
  },
  branch: {
    findUnique: jest.fn().mockResolvedValue({ id: 'mbo' }),
    findMany: jest.fn().mockResolvedValue([]),
  },
  refreshToken: {
    create: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
};

const mockUsersService = {
  findById: jest.fn(),
  findByEmail: jest.fn(),
};

const mockJwtService = {
  sign: jest.fn().mockReturnValue('mock.jwt.token'),
};

const mockConfigService = {
  get: jest.fn((key: string) => {
    if (key === 'JWT_REFRESH_TTL_DAYS') return '30';
    return undefined;
  }),
};

const mockAuditService = {
  record: jest.fn().mockResolvedValue(undefined),
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('AuthService', () => {
  let service: AuthService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockUsersService.findById.mockResolvedValue(mockUser);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: EmailTwoFactorService, useValue: {} },
        { provide: UsersService, useValue: mockUsersService },
        { provide: JwtService, useValue: mockJwtService },
        { provide: ConfigService, useValue: mockConfigService },
        { provide: PrismaService, useValue: mockPrisma },
        { provide: AuditService, useValue: mockAuditService },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  // -------------------------------------------------------------------------
  // login — happy path
  // -------------------------------------------------------------------------
  describe('login', () => {
    it('opens a Fleet Manager nationally while retaining the primary branch as account data', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        id: mockUser.id,
        passwordHash: await bcrypt.hash('password123', 12),
        isActive: true,
      });
      mockUsersService.findById.mockResolvedValue({ ...mockUser, role: 'FLT' });
      mockPrisma.refreshToken.create.mockResolvedValue(mockRefreshToken);

      const result = await service.login('fleet@example.test', 'password123', {
        email: 'fleet@example.test',
        ip: '127.0.0.1',
        userAgent: 'jest',
      });

      expect(result?.loginResponse?.user).toMatchObject({
        role: 'FLT',
        branchId: null,
        primaryBranchId: 'plc',
      });
      expect(mockJwtService.sign).toHaveBeenCalledWith(
        expect.objectContaining({ role: 'FLT', branchId: null }),
      );
      expect(mockPrisma.refreshToken.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ branchId: null }) }),
      );
      expect(mockPrisma.user.update).toHaveBeenCalledWith({
        where: { id: mockUser.id },
        data: { lastLoginAt: expect.any(Date) },
      });
    });

    it('returns loginResponse + rawRefreshToken on valid credentials', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        id: mockUser.id,
        passwordHash: await bcrypt.hash('password123', 12),
        isActive: true,
      });
      mockUsersService.findById.mockResolvedValue(mockUser);
      mockPrisma.refreshToken.create.mockResolvedValue(mockRefreshToken);
      mockPrisma.user.update.mockResolvedValue(mockUser);

      const result = await service.login('ops@portlog.test', 'password123', {
        email: 'ops@portlog.test',
        ip: '127.0.0.1',
        userAgent: 'jest',
      });

      expect(result).not.toBeNull();
      expect(result?.loginResponse?.accessToken).toBe('mock.jwt.token');
      expect(result?.loginResponse?.user.email).toBe(mockUser.email);
      expect(result?.loginResponse?.user.branchId).toBe('plc');
      expect(result?.rawRefreshToken).toBeDefined();
      // Raw token must be a 64-char hex string (32 bytes)
      expect(result?.rawRefreshToken).toMatch(/^[0-9a-f]{64}$/);
    });

    it('returns null on wrong password', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        id: mockUser.id,
        passwordHash: await bcrypt.hash('correct-password', 12),
        isActive: true,
      });

      const result = await service.login('ops@portlog.test', 'wrong-password', {
        email: 'ops@portlog.test',
        ip: '127.0.0.1',
        userAgent: 'jest',
      });

      expect(result).toBeNull();
    });

    it('returns null on unknown email', async () => {
      mockPrisma.user.findUnique.mockResolvedValue(null);

      const result = await service.login('notfound@portlog.test', 'password123', {
        email: 'notfound@portlog.test',
        ip: '127.0.0.1',
        userAgent: 'jest',
      });

      expect(result).toBeNull();
    });

    it('returns null for inactive user', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        id: mockUser.id,
        passwordHash: await bcrypt.hash('password123', 12),
        isActive: false,
      });

      const result = await service.login('ops@portlog.test', 'password123', {
        email: 'ops@portlog.test',
        ip: '127.0.0.1',
        userAgent: 'jest',
      });

      expect(result).toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // refresh — rotation
  // -------------------------------------------------------------------------
  describe('refresh', () => {
    it('rotates tokens on valid refresh token', async () => {
      mockPrisma.refreshToken.findUnique.mockResolvedValue(mockRefreshToken);
      mockPrisma.refreshToken.update.mockResolvedValue({
        ...mockRefreshToken,
        revokedAt: new Date(),
      });
      mockPrisma.refreshToken.create.mockResolvedValue({ ...mockRefreshToken, id: 'rt-cuid-2' });

      const result = await service.refresh('a'.repeat(64), { ip: '127.0.0.1', userAgent: 'jest' });

      expect(result.refreshResponse.accessToken).toBe('mock.jwt.token');
      expect(result.rawRefreshToken).toMatch(/^[0-9a-f]{64}$/);
      // Old token must have been revoked
      expect(mockPrisma.refreshToken.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: mockRefreshToken.id } }),
      );
    });

    it('throws 401 on unknown refresh token', async () => {
      mockPrisma.refreshToken.findUnique.mockResolvedValue(null);

      await expect(
        service.refresh('unknowntoken', { ip: '127.0.0.1', userAgent: 'jest' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('detects reuse of revoked token and revokes entire session', async () => {
      const revokedRecord = { ...mockRefreshToken, revokedAt: new Date(Date.now() - 1000) };
      mockPrisma.refreshToken.findUnique.mockResolvedValue(revokedRecord);
      mockPrisma.refreshToken.updateMany.mockResolvedValue({ count: 2 });

      await expect(
        service.refresh('revokedtoken', { ip: '127.0.0.1', userAgent: 'jest' }),
      ).rejects.toThrow(UnauthorizedException);

      // All active tokens for the user must have been revoked
      expect(mockPrisma.refreshToken.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: mockUser.id, revokedAt: null },
          data: { revokedAt: expect.any(Date) },
        }),
      );
    });

    it('throws 401 on expired refresh token', async () => {
      const expiredRecord = {
        ...mockRefreshToken,
        expiresAt: new Date(Date.now() - 1000),
        revokedAt: null,
      };
      mockPrisma.refreshToken.findUnique.mockResolvedValue(expiredRecord);

      await expect(
        service.refresh('expiredtoken', { ip: '127.0.0.1', userAgent: 'jest' }),
      ).rejects.toThrow(UnauthorizedException);
    });
  });
});

describe('session branch switching', () => {
  const user = {
    ...mockUser,
    branchAssignments: [{ branchId: 'mbo', branch: { id: 'mbo', name: 'Maracaibo', code: 'MBO' } }],
  };
  const service = new AuthService(
    mockUsersService as unknown as UsersService,
    mockJwtService as unknown as JwtService,
    mockConfigService as unknown as ConfigService,
    mockPrisma as unknown as PrismaService,
    mockAuditService as unknown as AuditService,
    {} as EmailTwoFactorService,
  );
  beforeEach(() => {
    jest.clearAllMocks();
    mockUsersService.findById.mockResolvedValue(user);
    mockPrisma.refreshToken.findUnique.mockResolvedValue({ ...mockRefreshToken, branchId: 'plc' });
    mockPrisma.refreshToken.create.mockResolvedValue(mockRefreshToken);
    mockPrisma.branch.findUnique.mockResolvedValue({ id: 'mbo' });
  });
  it('rotates only this session into an assigned branch, preserving the primary', async () => {
    const result = await service.switchBranch(user.id, 'mbo', 'raw-session', {
      ip: '127.0.0.1',
      userAgent: 'jest',
    });
    expect(result.loginResponse.user).toMatchObject({
      branchId: 'mbo',
      primaryBranchId: 'plc',
      branchCode: 'MBO',
    });
    expect(mockPrisma.refreshToken.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ userId: user.id, branchId: 'mbo' }),
      }),
    );
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });
  it('does not rotate on an unauthorized branch or national view', async () => {
    await expect(
      service.switchBranch(user.id, 'other', 'raw', { ip: '', userAgent: '' }),
    ).rejects.toThrow();
    await expect(
      service.switchBranch(user.id, null, 'raw', { ip: '', userAgent: '' }),
    ).rejects.toThrow();
    expect(mockPrisma.refreshToken.update).not.toHaveBeenCalled();
    expect(mockPrisma.refreshToken.create).not.toHaveBeenCalled();
  });
  it('rejects another user’s cookie or a revoked session', async () => {
    mockPrisma.refreshToken.findUnique.mockResolvedValue({ ...mockRefreshToken, userId: 'other' });
    await expect(
      service.switchBranch(user.id, 'mbo', 'raw', { ip: '', userAgent: '' }),
    ).rejects.toThrow(UnauthorizedException);
    mockPrisma.refreshToken.findUnique.mockResolvedValue({
      ...mockRefreshToken,
      revokedAt: new Date(),
    });
    await expect(
      service.switchBranch(user.id, 'mbo', 'raw', { ip: '', userAgent: '' }),
    ).rejects.toThrow(UnauthorizedException);
  });
  it('retains the selected branch on refresh and reloads current permissions', async () => {
    mockPrisma.refreshToken.findUnique.mockResolvedValue({ ...mockRefreshToken, branchId: 'mbo' });
    await service.refresh('raw', { ip: '', userAgent: '' });
    expect(mockJwtService.sign).toHaveBeenCalledWith(
      expect.objectContaining({ branchId: 'mbo', role: 'OPS' }),
    );
  });
  it.each([null, 'mbo'])('retains Fleet Manager context %s across refresh', async (branchId) => {
    mockUsersService.findById.mockResolvedValue({ ...user, role: 'FLT' });
    mockPrisma.refreshToken.findUnique.mockResolvedValue({ ...mockRefreshToken, branchId });
    await service.refresh('raw', { ip: '', userAgent: '' });
    expect(mockJwtService.sign).toHaveBeenCalledWith(
      expect.objectContaining({ branchId, role: 'FLT' }),
    );
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });
  it('resolves username login separately from email', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(null);
    await service.validateUser('jose.romero', 'wrong-password');
    expect(mockPrisma.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { username: 'jose.romero' } }),
    );
    await service.validateUser('jose@example.test', 'wrong-password');
    expect(mockPrisma.user.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { email: 'jose@example.test' } }),
    );
  });
  it('rejects ambiguous shared-email login instead of guessing an identity', async () => {
    mockPrisma.user.findMany.mockResolvedValueOnce([
      { id: 'one', isActive: true, passwordHash: 'hash-one' },
      { id: 'two', isActive: true, passwordHash: 'hash-two' },
    ]);
    await expect(service.validateUser('plc@example.test', 'wrong-password')).resolves.toBeNull();
    expect(mockUsersService.findById).not.toHaveBeenCalled();
  });
});
