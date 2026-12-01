import { z } from 'zod';
import { attachmentIdsSchema } from '../attachments/index.js';
import { subDocTypeSchema, subDocExtraDataSchema } from './index.js';

export const groupEmailOptionsQuerySchema = z.object({
  subDocType: subDocTypeSchema,
  sofSubjectActivityId: z.string().min(1).max(100).optional(),
});
export type GroupEmailOptionsQuery = z.infer<typeof groupEmailOptionsQuerySchema>;

export const groupEmailPlanSchema = groupEmailOptionsQuerySchema
  .extend({
    groupIds: z
      .array(z.string().min(1).max(100))
      .min(1)
      .max(100)
      .refine((ids) => new Set(ids).size === ids.length, 'Select each group once.'),
    mode: z.enum(['separate', 'combined']).default('separate'),
    reportKey: z.string().regex(/^[a-f0-9]{64}$/),
    routingKey: z.string().regex(/^[a-f0-9]{64}$/),
    subject: z.string().min(1).max(500),
    bodyText: z.string().min(1, 'A shared report body is required.').max(200_000),
    sharedRemarks: z.string().max(10_000).default(''),
    groupRemarks: z
      .array(
        z.object({ groupId: z.string().min(1).max(100), remarks: z.string().max(10_000) }).strict(),
      )
      .max(100)
      .default([]),
    attachmentIds: attachmentIdsSchema,
    extraData: subDocExtraDataSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    for (const item of value.groupRemarks) {
      if (!value.groupIds.includes(item.groupId) || seen.has(item.groupId))
        ctx.addIssue({
          code: 'custom',
          path: ['groupRemarks'],
          message: 'Remarks must belong to a selected group, once only.',
        });
      seen.add(item.groupId);
    }
  });
export type GroupEmailPlan = z.infer<typeof groupEmailPlanSchema>;
export const groupEmailSendSchema = groupEmailPlanSchema
  .safeExtend({
    confirmedDispatchIds: z.array(z.string().min(1).max(100)).max(100).default([]),
  })
  .superRefine((value, ctx) => {
    if (value.mode === 'separate' && value.groupIds.length !== 1)
      ctx.addIssue({
        code: 'custom',
        path: ['groupIds'],
        message: 'Separate delivery requires one independent request per group.',
      });
  });
export type GroupEmailSend = z.infer<typeof groupEmailSendSchema>;

export const groupEmailOptionsSchema = z.object({
  reportKey: z.string(),
  routingKey: z.string(),
  mandatoryCcAddresses: z.array(z.string()),
  groups: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      labels: z.array(z.string()),
      addresses: z.array(z.string()),
      lastSentAt: z.string().datetime().nullable(),
    }),
  ),
});
export type GroupEmailOptions = z.infer<typeof groupEmailOptionsSchema>;
export const groupEmailPreviewSchema = z.object({
  items: z.array(
    z.object({
      groupIds: z.array(z.string()),
      toAddresses: z.array(z.string()),
      ccAddresses: z.array(z.string()),
      bodyText: z.string(),
      duplicates: z.array(
        z.object({ groupId: z.string(), dispatchId: z.string(), sentAt: z.string().datetime() }),
      ),
    }),
  ),
});
export type GroupEmailPreview = z.infer<typeof groupEmailPreviewSchema>;

/** Plain-text remarks replace the shared note for a specific audience. The
 * shared body always remains shared and is labelled accordingly in the UI. */
export function appendGroupRemarks(body: string, remarks: string): string {
  if (!remarks.trim()) return body;
  const signature = body.search(/^[\t ]*Best Regards[\t ]*,?[\t ]*\r?$/im);
  const prefix = signature < 0 ? body : body.slice(0, signature);
  const note = `${/^Remarks:\s*$/m.test(prefix) ? '' : 'Remarks:\n'}${remarks.trim()}\n\n`;
  return signature < 0
    ? `${body.trimEnd()}\n\n${note.trimEnd()}`
    : `${body.slice(0, signature).trimEnd()}\n\n${note}${body.slice(signature)}`;
}
