import { z } from 'zod';
import { NominationStatusSchema, NominationTypeSchema, NominationKindSchema } from './enums.js';
import { NominationParcelSchema, NominationParcelReadSchema } from './parcel.js';
import { BranchSummarySchema } from '../master-data/branch/index.js';
import { clearableCuid, partialForUpdate } from '../common/fields.js';
import { NominationClientSchema, NominationClientCreateSchema } from './client.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** cuid()-keyed foreign key pointing at an M2 master-data entity */
const cuidFk = z.string().cuid();
// Routing fields identify directory records, never hand-typed email addresses.
const routingCuid = () =>
  z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
    z
      .string()
      .cuid()
      .regex(/^c[a-z0-9]+$/i, 'Select a directory record.')
      .nullish(),
  );

/**
 * Lay days form a range: the last day can never precede the first.
 * A single-day laycan (first === last) is legitimate, so the check is inclusive.
 * The issue is reported on both fields so whichever one the user is looking at
 * shows the error.
 */
function checkLayDaysOrder(
  data: { layDaysFirst?: Date | null; layDaysLast?: Date | null },
  ctx: z.RefinementCtx,
): void {
  if (data.layDaysFirst == null || data.layDaysLast == null) return;
  if (data.layDaysFirst <= data.layDaysLast) return;

  const message = 'Lay days "to" must be on or after lay days "from"';
  ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: ['layDaysFirst'] });
  ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: ['layDaysLast'] });
}

// ---------------------------------------------------------------------------
// NominationCreateSchema
// Required: shipParticularId, branchId, dateNominated, nominationType
// All other fields optional. Status is implicitly DRAFT (server-assigned).
// correlative is server-assigned — never accepted on input.
// ---------------------------------------------------------------------------
const NominationInputSchema = z.object({
  // Vessel — required
  shipParticularId: cuidFk,

  // Voyage — voyageNumber is auto-assigned from correlative if omitted
  voyageNumber: z.string().max(20).optional(),
  // True vessel voyage, separate from the legacy internal identifier.
  vesselVoyageNumber: z
    .string()
    .trim()
    .max(100)
    .regex(/^[^\r\n]*$/, 'Voyage number must be a single line.')
    .nullish()
    .transform((value) => (value === '' ? null : value)),

  // Branch — resolves Open Question #5
  branchId: cuidFk,

  // One commercial client for the nomination. This is independent from the
  // operational party rows in nominationClients.
  clientId: clearableCuid(),

  // Operational charterer. Kept separate from the commercial Client record.
  chartererId: clearableCuid(),

  masterContactId: routingCuid(),
  firstMessageGroupId: routingCuid(),
  secondMessageGroupId: routingCuid(),
  thirdMessageGroupId: routingCuid(),
  alwaysCopyGroupId: routingCuid(),

  // Supplementary fields from legacy General Info tab
  nomReply: z.coerce.date().optional(),
  mobileOnBoard: z.string().max(50).optional(),
  referenceNo: z.string().max(100).optional(),
  administrativeSnOt: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^(?:(?:SN|OT)\d{1,12}\/\d{2}(?:\/[A-Z0-9-]{1,20})?)?$/, 'Formato SN1234/26/ABC.')
    .nullish()
    .transform((value) => (value === '' ? null : value)),

  // Snapshot/override of the vessel's main particulars for this call.
  sdwt: z.coerce.number().nonnegative().nullable().optional(),
  grt: z.coerce.number().nonnegative().nullable().optional(),
  loa: z.coerce.number().nonnegative().nullable().optional(),

  contactBlackBerry: z.string().max(255).optional().nullable(),
  blindCopy: z.string().max(255).optional().nullable(),

  // Email recipients — saved at creation and used by all email sends in this nomination flow
  emailTo: z.array(z.string().email()).default([]),
  emailCc: z.array(z.string().email()).default([]),
  emailBcc: z.array(z.string().email()).default([]),

  // Ports — all optional cuid FKs; pierId references Pier (child of opPort)
  opPortId: cuidFk.nullish(),
  pierId: cuidFk.nullish(),
  lastPortId: cuidFk.optional(),
  nextPortId: cuidFk.optional(),
  disPortId: cuidFk.optional(),

  // Dates — ISO 8601 strings coerced to Date; UTC required
  dateNominated: z.coerce.date(),
  layDaysFirst: z.coerce.date().nullable().optional(),
  layDaysLast: z.coerce.date().nullable().optional(),
  etaDate: z.coerce.date().nullable().optional(),

  // People — nominatedById is a cuid FK; others are free-text
  nominatedById: cuidFk.optional(),
  master: z.string().max(255).optional(),
  mic: z.string().max(255).optional(),
  broker: z.string().max(255).optional(),
  boardingClerk: z.string().max(255).optional(),
  inspector: z.string().max(255).optional(),

  // Type + subject
  nominationType: NominationTypeSchema.default('CHARTERERS_AGENTS_ONLY'),
  // SN or OT series — chosen at creation, then immutable (omitted from update).
  // OT nominations only accept OT-category products (enforced in the service layer).
  kind: NominationKindSchema.default('SN'),
  subject: z.string().max(500).optional(),

  // Parcels (JSON array of Product/Qtty/Unit/Oper rows, extended with cargo-update figures)
  parcels: z.array(NominationParcelSchema).default([]),

  // Client list rows — created atomically with the nomination
  nominationClients: z.array(NominationClientCreateSchema).default([]),
});

export const NominationCreateSchema = NominationInputSchema.superRefine(checkLayDaysOrder);

// ---------------------------------------------------------------------------
// NominationUpdateSchema
// Partial of create, excluding status (status transitions via separate endpoint)
// ---------------------------------------------------------------------------
export const NominationUpdateSchema = partialForUpdate(
  NominationInputSchema.omit({ nominationClients: true, kind: true }),
).superRefine(checkLayDaysOrder);

// ---------------------------------------------------------------------------
// NominationStatusTransitionSchema
// reason is required when toStatus === 'CANCELLED'
// ---------------------------------------------------------------------------
export const NominationStatusTransitionSchema = z
  .object({
    toStatus: NominationStatusSchema,
    reason: z.string().min(1).max(500).optional(),
  })
  .refine((v) => v.toStatus !== 'CANCELLED' || (v.reason != null && v.reason.length > 0), {
    message: 'reason is required when cancelling a nomination',
    path: ['reason'],
  });

// ---------------------------------------------------------------------------
// NominationListQuerySchema
// page defaults to 1, pageSize default 25 max 100
// search matches voyageNumber, shipParticulars.name, or correlative
// dateFrom/dateTo filter on dateNominated
// ---------------------------------------------------------------------------
export const NominationListQuerySchema = z.object({
  status: NominationStatusSchema.optional(),
  scope: z.enum(['active', 'all']).optional(),
  portId: cuidFk.optional(),
  country: z.string().max(120).optional(),
  shipParticularId: cuidFk.optional(),
  dateFrom: z.coerce.date().optional(),
  dateTo: z.coerce.date().optional(),
  search: z.string().max(100).optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(25),
});

// ---------------------------------------------------------------------------
// NominationListSearchSchema — the URL search-param shape for the list route.
//
// Identical to NominationListQuerySchema except that dateFrom/dateTo stay plain `YYYY-MM-DD`
// strings instead of being coerced to Date. This is load-bearing, not a style choice:
// TanStack Router's replaceEqualDeep (router-core/utils) preserves referential identity only for
// plain objects and arrays — anything else returns the new value. A Date in search params is
// therefore a brand-new instance on every parse, so useSearch() hands back a new object on every
// render and the page spins in an infinite render loop. Selecting a date used to wedge the tab.
//
// Keep dates as strings anywhere they live in router search params. The API boundary
// (NominationListQuerySchema, used by the controller) still coerces to Date for Prisma.
// ---------------------------------------------------------------------------
export const NominationListSearchSchema = NominationListQuerySchema.extend({
  dateFrom: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  dateTo: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

// ---------------------------------------------------------------------------
// NominationListItemSchema — slim shape for GET /api/nominations list screen
// ---------------------------------------------------------------------------
export const NominationListItemSchema = z.object({
  id: z.string().uuid(),
  correlative: z.number().int().positive(),
  businessReference: z.string().nullish(),
  voyageNumber: z.string(),
  voyageCode: z.string().nullable(),
  vesselVoyageNumber: z.string().nullish(),
  status: NominationStatusSchema,
  nominationType: NominationTypeSchema,
  kind: NominationKindSchema,
  // Issued snapshot for new records, original reference convention for legacy rows.
  snOt: z.string(),
  dateNominated: z.coerce.date(),
  shipParticular: z.object({
    id: cuidFk,
    name: z.string(),
    callSign: z.string(),
  }),
  opPort: z
    .object({
      id: cuidFk,
      name: z.string(),
      abbreviation: z.string().nullable(),
    })
    .nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

// ---------------------------------------------------------------------------
// NominationStatusHistoryItemSchema — single row in the status audit trail
// ---------------------------------------------------------------------------
export const NominationStatusHistoryItemSchema = z.object({
  id: z.string().uuid(),
  nominationId: z.string().uuid(),
  fromStatus: NominationStatusSchema.nullable(),
  toStatus: NominationStatusSchema,
  reason: z.string().nullable(),
  changedBy: z.object({
    id: cuidFk,
    email: z.string().email(),
  }),
  createdAt: z.coerce.date(),
});

// ---------------------------------------------------------------------------
// NominationSchema — full read shape for GET /api/nominations/:id
// ---------------------------------------------------------------------------
const PortSummarySchema = z
  .object({
    id: cuidFk,
    name: z.string(),
    abbreviation: z.string().nullable(),
  })
  .nullable();

const UserSummarySchema = z
  .object({
    id: cuidFk,
    email: z.string().email(),
  })
  .nullable();

export const NominationSchema = z.object({
  id: z.string().uuid(),
  correlative: z.number().int().positive(),
  businessReference: z.string().nullish(),

  // Voyage
  voyageNumber: z.string(),
  voyageCode: z.string().nullable(),
  vesselVoyageNumber: z.string().nullish(),

  // Vessel
  shipParticularId: cuidFk,
  shipParticular: z.object({
    id: cuidFk,
    name: z.string(),
    callSign: z.string(),
    imoNumber: z.string().nullable(),
    abbreviation: z.string().nullable(),
    loa: z.coerce.number().nullable().optional(),
    dwt: z.coerce.number().nullable().optional(),
    grt: z.coerce.number().nullable().optional(),
    nrt: z.coerce.number().nullable().optional(),
    flag: z.object({ name: z.string() }).nullable().optional(),
  }),

  // Branch — resolves Open Question #5
  branchId: z.string().nullable(),
  branch: BranchSummarySchema.nullable(),

  // Commercial client — separate from the operational Client List rows
  clientId: cuidFk.nullable(),
  client: z.object({ id: cuidFk, name: z.string() }).nullable(),
  chartererId: cuidFk.nullable(),
  charterer: z.object({ id: cuidFk, name: z.string() }).nullable(),

  // Supplementary fields from legacy General Info tab
  nomReply: z.coerce.date().nullable(),
  mobileOnBoard: z.string().nullable(),
  referenceNo: z.string().nullable(),
  administrativeSnOt: z.string().nullish().default(null),
  sdwt: z.coerce.number().nullable(),
  grt: z.coerce.number().nullable(),
  loa: z.coerce.number().nullable(),

  contactBlackBerry: z.string().nullable(),
  blindCopy: z.string().nullable(),

  // Email recipients — used by all email sends in this nomination flow
  emailTo: z.array(z.string()).default([]),
  emailCc: z.array(z.string()).default([]),
  emailBcc: z.array(z.string()).default([]),

  // Ports
  opPortId: cuidFk.nullable(),
  opPort: PortSummarySchema,
  pierId: cuidFk.nullable(),
  pier: z.object({ id: z.string(), name: z.string() }).nullable(),
  lastPortId: cuidFk.nullable(),
  lastPort: PortSummarySchema,
  nextPortId: cuidFk.nullable(),
  nextPort: PortSummarySchema,
  disPortId: cuidFk.nullable(),
  disPort: PortSummarySchema,

  // Dates
  dateNominated: z.coerce.date(),
  layDaysFirst: z.coerce.date().nullable(),
  layDaysLast: z.coerce.date().nullable(),
  etaDate: z.coerce.date().nullable(),

  masterContactId: cuidFk.nullish().default(null),
  masterContact: z
    .object({ id: z.string(), name: z.string(), emails: z.array(z.string()) })
    .nullish()
    .default(null),
  firstMessageGroupId: cuidFk.nullish().default(null),
  firstMessageGroup: z.object({ id: z.string(), name: z.string() }).nullish().default(null),
  secondMessageGroupId: cuidFk.nullish().default(null),
  secondMessageGroup: z.object({ id: z.string(), name: z.string() }).nullish().default(null),
  thirdMessageGroupId: cuidFk.nullish().default(null),
  thirdMessageGroup: z.object({ id: z.string(), name: z.string() }).nullish().default(null),
  alwaysCopyGroupId: cuidFk.nullish().default(null),
  alwaysCopyGroup: z.object({ id: z.string(), name: z.string() }).nullish().default(null),

  // People
  nominatedById: cuidFk.nullable(),
  nominatedBy: UserSummarySchema,
  master: z.string().nullable(),
  mic: z.string().nullable(),
  broker: z.string().nullable(),
  boardingClerk: z.string().nullable(),
  inspector: z.string().nullable(),

  // Type + subject
  nominationType: NominationTypeSchema,
  // SN or OT series + its rendered reference (e.g. "OT-26/0008")
  kind: NominationKindSchema,
  snOt: z.string(),
  subject: z.string().nullable(),

  // Parcels — lenient read schema; strict validation only on create/update
  parcels: z.array(NominationParcelReadSchema),

  // Client list rows
  nominationClients: z.array(NominationClientSchema).default([]),

  // State machine
  status: NominationStatusSchema,
  statusHistory: z.array(NominationStatusHistoryItemSchema),

  // Audit
  createdById: cuidFk,
  createdBy: z.object({
    id: cuidFk,
    email: z.string().email(),
  }),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

// ---------------------------------------------------------------------------
// NominationListResponseSchema — paginated list response from GET /api/nominations
// ---------------------------------------------------------------------------
export const NominationListResponseSchema = z.object({
  items: z.array(NominationListItemSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
});

// ---------------------------------------------------------------------------
// Inferred TypeScript types
// ---------------------------------------------------------------------------
export type NominationListResponse = z.infer<typeof NominationListResponseSchema>;
export type NominationCreateInput = z.infer<typeof NominationCreateSchema>;
export type NominationUpdateInput = z.infer<typeof NominationUpdateSchema>;
export type NominationStatusTransition = z.infer<typeof NominationStatusTransitionSchema>;
export type NominationListQuery = z.infer<typeof NominationListQuerySchema>;
export type NominationListSearch = z.infer<typeof NominationListSearchSchema>;
export type NominationListItem = z.infer<typeof NominationListItemSchema>;
export type NominationStatusHistoryItem = z.infer<typeof NominationStatusHistoryItemSchema>;
export type Nomination = z.infer<typeof NominationSchema>;
