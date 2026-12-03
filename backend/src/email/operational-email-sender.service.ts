import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { hasManagementAccess, UserOperationalRoleSchema } from '@portlog/schemas';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service.js';

const senderMapSchema = z
  .record(
    z.string().regex(/^[A-Z0-9]{2,12}$/),
    z
      .partialRecord(UserOperationalRoleSchema, z.string().email())
      .refine((roles) => Object.keys(roles).length > 0),
  )
  .refine((branches) => Object.keys(branches).length > 0);

/** Internal context supplied by dispatch services, never accepted from an HTTP DTO. */
export interface OperationalSenderContext {
  userId: string;
  branchId: string | null;
}

@Injectable()
export class OperationalEmailSenderService {
  private readonly senders: z.infer<typeof senderMapSchema> | undefined;

  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    const raw = config.get<string>('OPERATIONAL_EMAIL_SENDERS_JSON')?.trim();
    if (raw) {
      try {
        this.senders = senderMapSchema.parse(JSON.parse(raw));
      } catch {
        // Never echo configuration or include arbitrary addresses in startup errors.
        throw new Error(
          'OPERATIONAL_EMAIL_SENDERS_JSON must map branch codes and positions to individual mailbox addresses.',
        );
      }
    }
  }

  async resolve(context: OperationalSenderContext): Promise<string | undefined> {
    // Rollout is opt-in; authentication mail and unconfigured installations retain SMTP_FROM.
    if (!this.senders) return undefined;
    if (!context.branchId) {
      throw new BadRequestException(
        'An assigned record branch is required to select the operational sender.',
      );
    }
    const [user, branch] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: context.userId },
        select: {
          isActive: true,
          role: true,
          operationalRole: true,
          branchId: true,
          branchAssignments: { select: { branchId: true } },
        },
      }),
      this.prisma.branch.findUnique({ where: { id: context.branchId }, select: { code: true } }),
    ]);
    if (!user?.isActive) throw new ForbiddenException('An active personal account is required.');
    if (
      !hasManagementAccess(user) &&
      user.branchId !== context.branchId &&
      !user.branchAssignments.some((assignment) => assignment.branchId === context.branchId)
    ) {
      throw new ForbiddenException('The operational sender requires an authorized record branch.');
    }
    const from =
      branch?.code && user.operationalRole
        ? this.senders[branch.code]?.[user.operationalRole]
        : undefined;
    if (!from) {
      throw new BadRequestException(
        'No operational sender is configured for this branch and position. Contact the mail administrator.',
      );
    }
    return from;
  }
}
