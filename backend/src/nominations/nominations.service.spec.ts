import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  MethodNotAllowedException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  NominationsService,
  alignFigureColumn,
  dedupeEmails,
  formatCargoQuantity,
  formatEtcStamp,
  formatLaydayRange,
} from './nominations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { EmailService } from '../email/email.service.js';
import { AttachmentsService } from '../attachments/attachments.service.js';
import { EmailTemplateService } from '../email-templates/email-template.service.js';
import { NominationInstructionsDocxService } from './nomination-instructions-docx.service.js';
import { NominationsController } from './nominations.controller.js';
import type { RequestUser } from '../auth/jwt.strategy.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const NOW = new Date('2026-01-15T12:00:00Z');
const USER_ID = 'cluser0000000001';
const NOM_ID = '00000000-0000-0000-0000-000000000001';
const NOM_CLIENT_ID = '00000000-0000-0000-0000-000000000002';
const DIRECTORY_ID = 'cms2268fg00cspz6hc0dz4yac';

const mockNomBase = {
  id: NOM_ID,
  correlative: 1,
  voyageNumber: '01/PLC',
  voyageCode: null,
  shipParticularId: 'clship0000000001',
  shipParticular: {
    id: 'clship0000000001',
    name: 'MV Test',
    callSign: 'TEST',
    imoNumber: null,
    abbreviation: null,
  },
  operatorId: null,
  operator: null,
  operatorVariant: null,
  operatorContactId: null,
  charterId: null,
  charter: null,
  charterVariant: null,
  charterContactId: null,
  ownerId: null,
  owner: null,
  ownerVariant: null,
  ownerContactId: null,
  shipperId: null,
  client: null,
  shipperVariant: null,
  shipperContactId: null,
  contactBlackBerry: null,
  blindCopy: null,
  opPortId: null,
  opPort: null,
  pierId: null,
  pier: null,
  lastPortId: null,
  lastPort: null,
  nextPortId: null,
  nextPort: null,
  disPortId: null,
  disPort: null,
  dateNominated: NOW,
  layDaysFirst: null,
  layDaysLast: null,
  etaDate: null,
  nominatedById: null,
  nominatedBy: null,
  master: null,
  mic: null,
  broker: null,
  boardingClerk: null,
  inspector: null,
  nominationType: 'FULL_AGENCY' as const,
  kind: 'SN' as const,
  subject: null,
  parcels: [],
  status: 'NOMINATED' as const,
  statusHistory: [],
  createdById: USER_ID,
  createdBy: { id: USER_ID, email: 'ops@portlog.com' },
  createdAt: NOW,
  updatedAt: NOW,
  // Status facts include (no sent PREARRIVAL/SOF dispatches) → derives to NOMINATED.
  pedr: { emailDispatches: [] },
};

// ---------------------------------------------------------------------------
// Compose fixtures — shared by every getComposeData describe below
// ---------------------------------------------------------------------------

const TERMINAL_EMAILS = ['loadingmaster@taecjaa.com', 'ops@taecjaa.com'];
const SHIPPER_EMAILS = ['docs@cargill.com'];

/** Branch as the compose select shapes it; email lists set per case. */
const BRANCH_FIXTURE = {
  name: 'José Branch',
  code: 'JSE',
  emails: [] as string[],
  address: null,
  phone: null,
  fax: null,
  mobile24h: null,
  coverage: null,
  contactName: null,
  contactTitle: null,
  contactMobile: null,
  contactEmails: [] as string[],
  centralEmails: [] as string[],
};

/** A nomination shaped like the compose select, overridable per case. */
function composeNomination(overrides: Record<string, unknown> = {}) {
  return {
    emailTo: ['charterer@ril.com'],
    emailCc: ['ops@navieramar.com'],
    emailBcc: [],
    subject: null,
    referenceNo: null,
    parcels: [],
    dateNominated: NOW,
    voyageNumber: '029',
    correlative: 1522,
    kind: 'SN' as const,
    layDaysFirst: null,
    layDaysLast: null,
    etaDate: null,
    nominationType: 'FULL_AGENCY' as const,
    master: null,
    nominationClients: [
      { type: 'Charterer', name: 'Reliance Industries Limited', client: null },
      {
        type: 'Shipper',
        name: 'Cargill S.A.',
        client: { name: 'Cargill S.A.', emails: SHIPPER_EMAILS },
      },
    ],
    nominatedBy: null,
    shipParticular: { name: 'HAKKAISAN' },
    opPort: { name: 'PDVSA TAECJAA OFF-SHORE PLATFORM, JOSE', emails: TERMINAL_EMAILS },
    lastPort: null,
    nextPort: null,
    branch: null,
    ...overrides,
  };
}

function nominationInstructionsFixture(overrides: Record<string, unknown> = {}) {
  return {
    correlative: 1522,
    kind: 'SN' as const,
    voyageNumber: '029',
    referenceNo: null,
    subject: 'MV HAKKAISAN nomination',
    dateNominated: NOW,
    layDaysFirst: null,
    layDaysLast: null,
    etaDate: null,
    emailTo: [],
    emailCc: [],
    emailBcc: [],
    master: null,
    mic: null,
    broker: null,
    boardingClerk: null,
    inspector: null,
    parcels: [],
    client: {
      id: 'client-1',
      name: 'Instructions Client',
      phones: [],

      emails: [],
      addresses: [],

      instructions: 'Follow the standing instructions.',
      emailGroups: [],
      contactLinks: [],
    },
    charterer: null,
    shipParticular: {
      name: 'HAKKAISAN',
      owner: null,
      operator: null,
    },
    branch: { name: 'José Branch', code: 'JSE', address: null, phone: null },
    opPort: null,
    pier: null,
    lastPort: null,
    nextPort: null,
    disPort: null,
    nominationClients: [],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Prisma mock
// ---------------------------------------------------------------------------

const mockPrisma = {
  nominationNumberingConfig: { findUnique: jest.fn().mockResolvedValue(null) },
  nominationNumberSeries: { updateMany: jest.fn(), findUniqueOrThrow: jest.fn() },
  nomination: {
    create: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  },
  nominationStatusHistory: {
    create: jest.fn(),
  },
  nominationClient: {
    create: jest.fn(),
    createMany: jest.fn(),
    findMany: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  },
  pedr: {
    create: jest.fn(),
    findUnique: jest.fn(),
  },
  pedrStageHistory: {
    create: jest.fn(),
  },
  cargo: {
    findMany: jest.fn(),
  },
  contact: { findUnique: jest.fn() },
  user: {
    findUnique: jest.fn(),
    findMany: jest.fn(async (args) => {
      const user = await mockPrisma.user.findUnique(args);
      return user ? [user] : [];
    }),
  },
  agent: {
    findMany: jest.fn().mockResolvedValue([]),
  },
  port: { findFirst: jest.fn() },
  branch: { findUnique: jest.fn() },
  emailDispatch: {
    create: jest.fn(),
    update: jest.fn(),
  },
  sofTimesheet: {
    findMany: jest.fn().mockResolvedValue([]),
    findUnique: jest.fn(),
  },
  $transaction: jest.fn(),
};

const mockEmailService = {
  send: jest.fn(),
};

const mockAttachmentsService = {
  resolveForSend: jest.fn().mockResolvedValue([]),
  linkToEmailDispatch: jest.fn().mockResolvedValue(undefined),
};

// Template rendering is covered by email-template.service.spec.ts, which renders
// the real files; here the stub returns a fixed body so compose specs can assert
// on recipients and on the variables handed to the template.
const mockEmailTemplateService = {
  render: jest.fn(),
};

const mockNominationInstructionsDocx = {
  render: jest.fn().mockReturnValue(Buffer.from('rendered-docx')),
};

/** The variables handed to the template on the most recent render. */
function lastTemplateVars(): Record<string, unknown> {
  const calls = mockEmailTemplateService.render.mock.calls as unknown[][];
  const last = calls[calls.length - 1];
  return (last?.[1] ?? {}) as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('NominationsService', () => {
  let service: NominationsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPrisma.nominationNumberingConfig.findUnique.mockResolvedValue(null);
    mockPrisma.branch.findUnique.mockResolvedValue(null);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NominationsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: EmailService, useValue: mockEmailService },
        { provide: AttachmentsService, useValue: mockAttachmentsService },
        { provide: EmailTemplateService, useValue: mockEmailTemplateService },
        {
          provide: NominationInstructionsDocxService,
          useValue: mockNominationInstructionsDocx,
        },
      ],
    }).compile();

    service = module.get<NominationsService>(NominationsService);
  });

  // -------------------------------------------------------------------------
  // 1. create — happy path
  // -------------------------------------------------------------------------
  describe('create', () => {
    it('persists a new issued snapshot from its initialized series inside the create transaction', async () => {
      mockPrisma.nominationNumberingConfig.findUnique.mockResolvedValue({
        cutoverAt: NOW,
        otScope: 'GLOBAL',
      });
      mockPrisma.nominationNumberSeries.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.nominationNumberSeries.findUniqueOrThrow.mockResolvedValue({ nextValue: 3141 });
      mockPrisma.branch.findUnique.mockResolvedValue({ code: 'PBO' });
      mockPrisma.$transaction.mockImplementation(
        async (fn: (tx: typeof mockPrisma) => Promise<unknown>) => fn(mockPrisma),
      );
      mockPrisma.nomination.create.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) => ({ ...mockNomBase, ...data }),
      );
      mockPrisma.pedr.create.mockResolvedValue({ id: 'pedr-new-number' });

      const result = await service.create(
        {
          shipParticularId: 'clship0000000001',
          branchId: 'clbranch000000001',
          voyageNumber: 'local-voyage',
          dateNominated: NOW,
          nominationType: 'FULL_AGENCY',
          kind: 'SN',
          parcels: [],
        },
        USER_ID,
      );
      expect(result.snOt).toBe('SN3140/26/PBO');
      expect(mockPrisma.nomination.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ businessReference: 'SN3140/26/PBO' }),
        }),
      );
      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('returns nomination with snOt, initial NOMINATED history row, and auto-created PEDR', async () => {
      mockPrisma.$transaction.mockImplementation(
        async (fn: (tx: typeof mockPrisma) => Promise<unknown>) => {
          mockPrisma.nomination.create.mockResolvedValue(mockNomBase);
          mockPrisma.nominationStatusHistory.create.mockResolvedValue({});
          mockPrisma.pedr.create.mockResolvedValue({ id: 'clpedr0000000001' });
          mockPrisma.pedrStageHistory.create.mockResolvedValue({});
          return fn(mockPrisma);
        },
      );

      const result = await service.create(
        {
          shipParticularId: 'clship0000000001',
          branchId: 'clbranch000000001',
          voyageNumber: '01/PLC',
          vesselVoyageNumber: '005-26',
          dateNominated: NOW,
          nominationType: 'FULL_AGENCY',
          parcels: [],
        },
        USER_ID,
      );

      expect(result.snOt).toBe('SN-26/0001');
      expect(result.correlative).toBe(1);
      expect(mockPrisma.nomination.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ voyageNumber: '01/PLC', vesselVoyageNumber: '005-26' }),
        }),
      );
      expect(result.status).toBe('NOMINATED');
      expect(mockPrisma.nominationStatusHistory.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ fromStatus: null, toStatus: 'NOMINATED' }),
        }),
      );
      expect(mockPrisma.pedr.create).toHaveBeenCalledTimes(1);
    });

    it('renders an OT- prefix and accepts an OT-category product', async () => {
      const otNom = {
        ...mockNomBase,
        correlative: 8,
        kind: 'OT' as const,
        parcels: [{ product: 'Combustible', quantity: 100, unit: 'BBL', operation: 'Load' }],
      };
      mockPrisma.cargo.findMany.mockResolvedValue([{ name: 'Combustible' }]);
      mockPrisma.$transaction.mockImplementation(
        async (fn: (tx: typeof mockPrisma) => Promise<unknown>) => {
          mockPrisma.nomination.create.mockResolvedValue(otNom);
          mockPrisma.nominationStatusHistory.create.mockResolvedValue({});
          mockPrisma.pedr.create.mockResolvedValue({ id: 'clpedr0000000001' });
          mockPrisma.pedrStageHistory.create.mockResolvedValue({});
          return fn(mockPrisma);
        },
      );

      const result = await service.create(
        {
          shipParticularId: 'clship0000000001',
          branchId: 'clbranch000000001',
          dateNominated: NOW,
          nominationType: 'FULL_AGENCY',
          kind: 'OT',
          parcels: [{ product: 'Combustible', quantity: 100, unit: 'BBL', operation: 'Load' }],
        },
        USER_ID,
      );

      expect(result.snOt).toBe('OT-26/0008');
      expect(result.kind).toBe('OT');
      expect(mockPrisma.nomination.create).toHaveBeenCalledTimes(1);
    });

    it('rejects an OT nomination carrying a non-OT product with BadRequest', async () => {
      // No OT cargo matches the parcel product → validation fails before insert.
      mockPrisma.cargo.findMany.mockResolvedValue([]);
      mockPrisma.$transaction.mockImplementation(
        async (fn: (tx: typeof mockPrisma) => Promise<unknown>) => fn(mockPrisma),
      );

      await expect(
        service.create(
          {
            shipParticularId: 'clship0000000001',
            branchId: 'clbranch000000001',
            dateNominated: NOW,
            nominationType: 'FULL_AGENCY',
            kind: 'OT',
            parcels: [{ product: 'Soja', quantity: 100, unit: 'MT', operation: 'Load' }],
          },
          USER_ID,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(mockPrisma.nomination.create).not.toHaveBeenCalled();
    });

    it('does not query the product catalog for SN nominations', async () => {
      mockPrisma.$transaction.mockImplementation(
        async (fn: (tx: typeof mockPrisma) => Promise<unknown>) => {
          mockPrisma.nomination.create.mockResolvedValue(mockNomBase);
          mockPrisma.nominationStatusHistory.create.mockResolvedValue({});
          mockPrisma.pedr.create.mockResolvedValue({ id: 'clpedr0000000001' });
          mockPrisma.pedrStageHistory.create.mockResolvedValue({});
          return fn(mockPrisma);
        },
      );

      await service.create(
        {
          shipParticularId: 'clship0000000001',
          branchId: 'clbranch000000001',
          dateNominated: NOW,
          nominationType: 'FULL_AGENCY',
          kind: 'SN',
          parcels: [{ product: 'Soja', quantity: 100, unit: 'MT', operation: 'Load' }],
        },
        USER_ID,
      );

      expect(mockPrisma.cargo.findMany).not.toHaveBeenCalled();
    });

    it('prioritizes the branch manager over a supervisor returned first', async () => {
      mockPrisma.agent.findMany.mockResolvedValue([
        { name: 'Bruno Supervisor', mobile: '+58 222', operationalRole: 'SUPERVISOR' },
        { name: 'Alicia Manager', mobile: '+58 111', operationalRole: 'BRANCH_MANAGER' },
        { name: 'Carla Boarding', mobile: '+58 333', operationalRole: 'SHIPPING_AGENT' },
        { name: 'Diego Boarding', mobile: '+58 444', operationalRole: 'SHIPPING_AGENT' },
      ]);
      mockPrisma.$transaction.mockImplementation(
        async (fn: (tx: typeof mockPrisma) => Promise<unknown>) => {
          mockPrisma.nomination.create.mockResolvedValue(mockNomBase);
          mockPrisma.nominationStatusHistory.create.mockResolvedValue({});
          mockPrisma.pedr.create.mockResolvedValue({ id: 'clpedr0000000001' });
          mockPrisma.pedrStageHistory.create.mockResolvedValue({});
          return fn(mockPrisma);
        },
      );

      await service.create(
        {
          shipParticularId: 'clship0000000001',
          branchId: 'clbranch000000001',
          dateNominated: NOW,
          nominationType: 'FULL_AGENCY',
        },
        USER_ID,
      );

      expect(mockPrisma.nomination.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            mic: 'Alicia Manager',
            boardingClerk: 'Carla Boarding',
            mobileOnBoard: '+58 333',
          }),
        }),
      );
    });

    it('preserves explicitly selected staff and mobile values on create', async () => {
      mockPrisma.agent.findMany.mockResolvedValue([
        { name: 'Default Manager', mobile: '+58 111', operationalRole: 'BRANCH_MANAGER' },
        { name: 'Default Boarding', mobile: '+58 222', operationalRole: 'SHIPPING_AGENT' },
      ]);
      mockPrisma.$transaction.mockImplementation(
        async (fn: (tx: typeof mockPrisma) => Promise<unknown>) => {
          mockPrisma.nomination.create.mockResolvedValue(mockNomBase);
          mockPrisma.nominationStatusHistory.create.mockResolvedValue({});
          mockPrisma.pedr.create.mockResolvedValue({ id: 'clpedr0000000001' });
          mockPrisma.pedrStageHistory.create.mockResolvedValue({});
          return fn(mockPrisma);
        },
      );

      await service.create(
        {
          shipParticularId: 'clship0000000001',
          branchId: 'clbranch000000001',
          dateNominated: NOW,
          nominationType: 'FULL_AGENCY',
          mic: 'Selected Manager',
          boardingClerk: 'Selected Boarding Agent',
          mobileOnBoard: '+58 999',
        },
        USER_ID,
      );

      expect(mockPrisma.nomination.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            mic: 'Selected Manager',
            boardingClerk: 'Selected Boarding Agent',
            mobileOnBoard: '+58 999',
          }),
        }),
      );
    });
  });

  // -------------------------------------------------------------------------
  // 2. update — terminal status blocks edit
  // -------------------------------------------------------------------------
  describe('update', () => {
    it('saves and clears explicit vessel VOY while retaining legacy voyageNumber', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue({ id: NOM_ID, status: 'NOMINATED' });
      mockPrisma.nomination.update.mockResolvedValue({
        ...mockNomBase,
        vesselVoyageNumber: '005-26',
      });
      const saved = await service.update(NOM_ID, { vesselVoyageNumber: '005-26' }, USER_ID);
      expect(saved.vesselVoyageNumber).toBe('005-26');
      expect(saved.voyageNumber).toBe(mockNomBase.voyageNumber);
      const data = mockPrisma.nomination.update.mock.calls[0]?.[0].data;
      expect(data).toEqual(expect.objectContaining({ vesselVoyageNumber: '005-26' }));
      expect(data).not.toHaveProperty('voyageNumber');
      mockPrisma.nomination.update.mockResolvedValue({ ...mockNomBase, vesselVoyageNumber: null });
      const cleared = await service.update(NOM_ID, { vesselVoyageNumber: null }, USER_ID);
      expect(cleared.vesselVoyageNumber).toBeNull();
      expect(cleared.voyageNumber).toBe(mockNomBase.voyageNumber);
    });

    it('allows update when the nomination is not cancelled', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue({ id: NOM_ID, status: 'NOMINATED' });
      mockPrisma.nomination.update.mockResolvedValue({ ...mockNomBase, voyageNumber: 'NEW' });

      const result = await service.update(NOM_ID, { voyageNumber: 'NEW' }, USER_ID);

      expect(result.voyageNumber).toBe('NEW');
      expect(result.status).toBe('NOMINATED');
    });

    it('throws ConflictException when nomination is CANCELLED', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue({ id: NOM_ID, status: 'CANCELLED' });

      await expect(service.update(NOM_ID, { voyageNumber: 'NEW' }, USER_ID)).rejects.toThrow(
        ConflictException,
      );
    });

    it('throws NotFoundException when nomination does not exist', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(null);

      await expect(service.update(NOM_ID, { voyageNumber: 'NEW' }, USER_ID)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('does not overwrite explicit staff values when the branch changes', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue({
        id: NOM_ID,
        status: 'NOMINATED',
        kind: 'SN',
        branchId: 'clbranch000000001',
      });
      mockPrisma.agent.findMany.mockResolvedValue([
        { name: 'Default Manager', mobile: '+58 111', operationalRole: 'BRANCH_MANAGER' },
        { name: 'Default Boarding', mobile: '+58 222', operationalRole: 'SHIPPING_AGENT' },
      ]);
      mockPrisma.nomination.update.mockResolvedValue(mockNomBase);

      await service.update(
        NOM_ID,
        {
          branchId: 'clbranch000000002',
          mic: 'Selected Manager',
          boardingClerk: 'Selected Boarding Agent',
          mobileOnBoard: '+58 999',
        },
        USER_ID,
      );

      expect(mockPrisma.nomination.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            mic: 'Selected Manager',
            boardingClerk: 'Selected Boarding Agent',
            mobileOnBoard: '+58 999',
          }),
        }),
      );
    });

    it('defaults blank staff values to one matching agent when the branch changes', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue({
        id: NOM_ID,
        status: 'NOMINATED',
        kind: 'SN',
        branchId: 'clbranch000000001',
      });
      mockPrisma.agent.findMany.mockResolvedValue([
        { name: 'Alicia Manager', mobile: '+58 111', operationalRole: 'BRANCH_MANAGER' },
        { name: 'Bruno Supervisor', mobile: '+58 222', operationalRole: 'SUPERVISOR' },
        { name: 'Carla Boarding', mobile: '+58 333', operationalRole: 'SHIPPING_AGENT' },
        { name: 'Diego Boarding', mobile: '+58 444', operationalRole: 'SHIPPING_AGENT' },
      ]);
      mockPrisma.nomination.update.mockResolvedValue(mockNomBase);

      await service.update(
        NOM_ID,
        {
          branchId: 'clbranch000000002',
          mic: '   ',
          boardingClerk: '',
          mobileOnBoard: ' ',
        },
        USER_ID,
      );

      expect(mockPrisma.nomination.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            mic: 'Alicia Manager',
            boardingClerk: 'Carla Boarding',
            mobileOnBoard: '+58 333',
          }),
        }),
      );
    });
  });

  // -------------------------------------------------------------------------
  // 3. nomination clients — one compatible directory association per row
  // -------------------------------------------------------------------------
  describe('nomination clients', () => {
    it('preserves the company link when its role changes', async () => {
      mockPrisma.nominationClient.findFirst.mockResolvedValue({
        id: NOM_CLIENT_ID,
        type: 'Charterer',
        clientId: DIRECTORY_ID,
        ownerId: null,
      });
      mockPrisma.nominationClient.update.mockResolvedValue({});
      await service.updateClient(NOM_ID, NOM_CLIENT_ID, { type: 'Shipper' });
      expect(mockPrisma.nominationClient.update).toHaveBeenCalledWith({
        where: { id: NOM_CLIENT_ID },
        data: { type: 'Shipper' },
      });
    });
    it('rejects two simultaneous identities even outside DTO validation', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue({ id: NOM_ID });
      await expect(
        service.addClient(NOM_ID, {
          type: 'Charterer',
          name: 'Company',
          clientId: DIRECTORY_ID,
          ownerId: DIRECTORY_ID,
        }),
      ).rejects.toThrow(BadRequestException);
    });
    it('accepts a Client in any role and clears a former Owner association', async () => {
      mockPrisma.nominationClient.findFirst.mockResolvedValue({
        id: NOM_CLIENT_ID,
        type: 'Shipper',
        ownerId: DIRECTORY_ID,
      });
      mockPrisma.nominationClient.update.mockResolvedValue({});
      await service.updateClient(NOM_ID, NOM_CLIENT_ID, { clientId: DIRECTORY_ID });
      expect(mockPrisma.nominationClient.update).toHaveBeenCalledWith({
        where: { id: NOM_CLIENT_ID },
        data: { clientId: DIRECTORY_ID, ownerId: null },
      });
    });
  });

  // -------------------------------------------------------------------------
  // 4. transition — invalid transition throws BadRequest
  // -------------------------------------------------------------------------
  describe('transition', () => {
    it('throws BadRequestException for a non-CANCELLED target (status is derived)', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue({ ...mockNomBase, status: 'NOMINATED' });

      await expect(service.transition(NOM_ID, { toStatus: 'IN_PORT' }, USER_ID)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('throws BadRequestException for CANCELLED without reason', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue({ ...mockNomBase, status: 'NOMINATED' });

      await expect(service.transition(NOM_ID, { toStatus: 'CANCELLED' }, USER_ID)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('throws BadRequestException when the nomination is already cancelled', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue({ ...mockNomBase, status: 'CANCELLED' });

      await expect(
        service.transition(NOM_ID, { toStatus: 'CANCELLED', reason: 'dupe' }, USER_ID),
      ).rejects.toThrow(BadRequestException);
    });

    it('cancels a NOMINATED nomination and writes one history row', async () => {
      const cancelledNom = { ...mockNomBase, status: 'CANCELLED' as const };

      mockPrisma.nomination.findUnique.mockResolvedValue({ ...mockNomBase, status: 'NOMINATED' });
      mockPrisma.$transaction.mockImplementation(
        async (fn: (tx: typeof mockPrisma) => Promise<unknown>) => {
          mockPrisma.nomination.update.mockResolvedValue(cancelledNom);
          mockPrisma.nominationStatusHistory.create.mockResolvedValue({});
          return fn(mockPrisma);
        },
      );

      const result = await service.transition(
        NOM_ID,
        { toStatus: 'CANCELLED', reason: 'duplicate nomination' },
        USER_ID,
      );

      expect((result as { status: string }).status).toBe('CANCELLED');
      expect(mockPrisma.nominationStatusHistory.create).toHaveBeenCalledTimes(1);
      expect(mockPrisma.nominationStatusHistory.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ fromStatus: 'NOMINATED', toStatus: 'CANCELLED' }),
        }),
      );
    });
  });

  // -------------------------------------------------------------------------
  // 4. delete — always throws MethodNotAllowed
  // -------------------------------------------------------------------------
  describe('delete', () => {
    it('throws MethodNotAllowedException', () => {
      expect(() => service.delete()).toThrow(MethodNotAllowedException);
    });
  });

  describe('nomination action message groups', () => {
    it('includes only the matching group for explicitly assigned nomination clients', async () => {
      const group = (id: string) => ({ id, name: id, members: [{ email: `${id}@example.test` }] });
      mockPrisma.nomination.findUnique.mockResolvedValue({
        clientId: 'instruction-client',
        chartererId: 'charterer',
        shipParticular: { operatorId: 'operator' },
        nominationClients: [
          {
            clientId: 'first',
            name: 'First Client',
            messageOrder: 1,
            client: {
              emailGroups: [
                { slot: 'FIRST_MESSAGE', emailGroup: group('first-group') },
                { slot: 'SECOND_MESSAGE', emailGroup: group('unassigned-second') },
              ],
            },
          },
          {
            clientId: 'unassigned',
            name: 'Unassigned Client',
            messageOrder: null,
            client: {
              emailGroups: [
                { slot: 'FIRST_MESSAGE', emailGroup: group('unassigned-client-group') },
              ],
            },
          },
          { clientId: null, name: 'Manual client', messageOrder: 3, client: null },
        ],
      });
      const context = await service.clientEmailContext(NOM_ID);
      expect(context.messageGroups).toEqual([
        {
          id: 'first-group',
          name: 'first-group',
          memberCount: 1,
          clientName: 'First Client',
          messageOrder: 1,
        },
      ]);
      expect(context.clientIds).toContain('instruction-client');
    });
    it('does not fall back to global or standing groups when no nomination slots are assigned', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue({
        clientId: 'instruction-client',
        chartererId: null,
        shipParticular: { operatorId: null },
        nominationClients: [],
      });
      expect((await service.clientEmailContext(NOM_ID)).messageGroups).toEqual([]);
    });
  });

  describe('instruction group slots', () => {
    it('uses explicit nomination message assignments and leaves unassigned slots empty', async () => {
      const fixture = nominationInstructionsFixture();
      mockPrisma.nomination.findUnique.mockResolvedValue({
        ...fixture,
        client: {
          ...fixture.client,
          emailGroups: [
            { slot: 'SECOND_MESSAGE', emailGroup: { name: 'Legacy second', members: [] } },
          ],
        },
        nominationClients: [
          {
            name: 'First recipient',
            type: 'Charterer',
            messageOrder: 1,
            client: {
              emailGroups: [
                {
                  slot: 'FIRST_MESSAGE',
                  emailGroup: {
                    name: 'Assigned first',
                    members: [{ email: 'first@example.test', displayName: null }],
                  },
                },
              ],
            },
          },
          { name: 'Third recipient', type: 'Owner', messageOrder: 3, client: null },
        ],
      });
      await service.generateNominationInstructions(NOM_ID);
      expect(mockNominationInstructionsDocx.render).toHaveBeenCalledWith(
        expect.objectContaining({
          firstMessage: 'first@example.test',
          secondMessage: '—',
          thirdMessage: '—',
        }),
      );
    });

    it('prints the four Client groups independently of nomination recipients', async () => {
      const fixture = nominationInstructionsFixture();
      mockPrisma.nomination.findUnique.mockResolvedValue({
        ...fixture,
        emailTo: ['unrelated-to@example.test'],
        emailBcc: ['private@example.test'],
        client: {
          ...fixture.client,
          instructions: 'Full standing instructions',
          emailGroups: ['FIRST_MESSAGE', 'SECOND_MESSAGE', 'THIRD_MESSAGE', 'CC_MESSAGE'].map(
            (slot, index) => ({
              slot,
              emailGroup: {
                name: `Group ${index + 1}`,
                members: [
                  { email: `group${index + 1}@example.test`, displayName: `Contact ${index + 1}` },
                ],
              },
            }),
          ),
        },
      });
      await service.generateNominationInstructions(NOM_ID);
      expect(mockNominationInstructionsDocx.render).toHaveBeenCalledWith(
        expect.objectContaining({
          firstMessage: 'group1@example.test',
          secondMessage: 'group2@example.test',
          thirdMessage: 'group3@example.test',
          ccMessage: 'group4@example.test',
          nominationInstructions: 'Full standing instructions',
        }),
      );
      expect(JSON.stringify(mockNominationInstructionsDocx.render.mock.calls[0])).not.toContain(
        'private@example.test',
      );
      expect(JSON.stringify(mockNominationInstructionsDocx.render.mock.calls[0])).not.toMatch(
        /Contact [1-4]|&lt;|&gt;/,
      );
    });

    it('omits display names in nomination overrides without changing stored members or routing', async () => {
      const fixture = {
        ...nominationInstructionsFixture(),
        firstMessageGroup: {
          name: 'Selected override',
          members: [
            { email: 'first@example.test', displayName: 'Named Person' },
            { email: 'other@example.test', displayName: 'Other Person' },
          ],
        },
        alwaysCopyGroup: {
          name: 'Fleet group',
          members: [{ email: 'fleet@example.test', displayName: 'Fleet Contact' }],
        },
      };
      const original = JSON.stringify(fixture);
      mockPrisma.nomination.findUnique.mockResolvedValue(fixture);
      await service.generateNominationInstructions(NOM_ID);
      expect(mockNominationInstructionsDocx.render).toHaveBeenCalledWith(
        expect.objectContaining({
          firstMessage: 'first@example.test\nother@example.test',
          ccMessage: 'fleet@example.test',
        }),
      );
      expect(JSON.stringify(fixture)).toBe(original);
      expect(mockPrisma.nomination.update).not.toHaveBeenCalled();
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('independent OPS instruction defaults', () => {
    it('maps each OPS textarea to its own template field without ADM content or mutation', async () => {
      const fixture = nominationInstructionsFixture();
      const client = {
        ...fixture.client,
        instructions: 'OPS CUSTOMER',
        operationalSpecialRequirements: 'OPS SPECIAL',
        operationalPortCostsBilling: 'OPS PORT',
        operationalCommercialOperatorBilling: 'OPS COMMERCIAL',
        operationalTechnicalManagementBilling: 'OPS TECH',
        administrativePortCostInstructions: 'ADM SPECIAL PORT',
        administrativePortCostsBilling: 'ADM BILLING PORT',
      };
      const original = JSON.stringify(client);
      mockPrisma.nomination.findUnique.mockResolvedValue({ ...fixture, client });
      await service.generateNominationInstructions(NOM_ID);
      expect(mockNominationInstructionsDocx.render).toHaveBeenCalledWith(
        expect.objectContaining({
          nominationInstructions: 'OPS CUSTOMER',
          nominationNotes: 'OPS SPECIAL',
          portCosts: 'OPS PORT',
          commercialOperator: 'OPS COMMERCIAL',
          technicalManager: 'OPS TECH',
        }),
      );
      expect(JSON.stringify(mockNominationInstructionsDocx.render.mock.calls)).not.toContain(
        'ADM ',
      );
      expect(JSON.stringify(client)).toBe(original);
    });
  });

  describe('instruction party placeholders', () => {
    it('uses selected roster parties when registry names are empty', async () => {
      const fixture = nominationInstructionsFixture();
      mockPrisma.nomination.findUnique.mockResolvedValue({
        ...fixture,
        shipParticular: {
          ...fixture.shipParticular,
          owner: { name: '  ' },
          operator: { name: '' },
        },
        nominationClients: [
          { type: 'Disponent Owner', name: '', messageOrder: null },
          { type: 'Head Owner', name: 'Selected Owner', messageOrder: null },
          { type: 'Commercial Operator', name: '', messageOrder: null },
          { type: 'Technical Operator', name: 'Selected Operator', messageOrder: null },
        ],
      });
      await service.generateNominationInstructions(NOM_ID);
      expect(mockNominationInstructionsDocx.render).toHaveBeenCalledWith(
        expect.objectContaining({
          owner: 'Selected Owner',
          operator: 'Selected Operator',
        }),
      );
    });

    it('leaves only missing Owner and Operator fields blank without changing other placeholders', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(nominationInstructionsFixture());
      await service.generateNominationInstructions(NOM_ID);
      expect(mockNominationInstructionsDocx.render).toHaveBeenCalledWith(
        expect.objectContaining({
          owner: '',
          operator: '',
          firstMessage: '—',
        }),
      );
    });

    it('preserves registered vessel parties ahead of legacy roster text', async () => {
      const fixture = nominationInstructionsFixture();
      mockPrisma.nomination.findUnique.mockResolvedValue({
        ...fixture,
        shipParticular: {
          ...fixture.shipParticular,
          owner: { name: 'Registered Owner' },
          operator: { name: 'Registered Operator' },
        },
        nominationClients: [
          { type: 'Disponent Owner', name: 'Legacy Owner' },
          { type: 'Commercial Operator', name: 'Legacy Operator' },
        ],
      });
      await service.generateNominationInstructions(NOM_ID);
      expect(mockNominationInstructionsDocx.render).toHaveBeenCalledWith(
        expect.objectContaining({
          owner: 'Registered Owner',
          operator: 'Registered Operator',
        }),
      );
    });
  });

  describe('generateNominationInstructions — charterer source', () => {
    it('uses Charterers when no separate instruction client exists', async () => {
      const fixture = nominationInstructionsFixture();
      mockPrisma.nomination.findUnique.mockResolvedValue({
        ...fixture,
        client: null,
        charterer: { ...fixture.client, name: 'Default Charterer' },
      });
      await service.generateNominationInstructions(NOM_ID);
      expect(mockNominationInstructionsDocx.render).toHaveBeenCalledWith(
        expect.objectContaining({
          portCosts: 'Default Charterer',
          nominationInstructions: 'Follow the standing instructions.',
        }),
      );
    });

    it('uses the charterer selected on the nomination instead of the legacy roster row', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        nominationInstructionsFixture({
          charterer: { name: 'Selected Charterer S.A.' },
          nominationClients: [
            {
              type: 'Charterer',
              name: 'Legacy Roster Charterer Ltd.',
              voyageRef: null,
              referenceNo: 'LEGACY-REF',
              proforma: 'LEGACY-PROFORMA',
            },
          ],
        }),
      );

      await service.generateNominationInstructions(NOM_ID);

      expect(mockPrisma.nomination.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({
            charterer: {
              select: expect.objectContaining({ id: true, name: true, instructions: true }),
            },
          }),
        }),
      );
      expect(mockNominationInstructionsDocx.render).toHaveBeenCalledWith(
        expect.objectContaining({
          charterer: 'Selected Charterer S.A.',
          commercialOperator:
            'Selected Charterer S.A.\nReference: LEGACY-REF\nProforma: LEGACY-PROFORMA',
        }),
      );
    });

    it('falls back to the legacy charterer roster row when no charterer is selected', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        nominationInstructionsFixture({
          nominationClients: [
            {
              type: 'Charterer',
              name: 'Legacy Roster Charterer Ltd.',
              voyageRef: null,
              referenceNo: 'LEGACY-REF',
              proforma: 'LEGACY-PROFORMA',
            },
          ],
        }),
      );

      await service.generateNominationInstructions(NOM_ID);

      expect(mockNominationInstructionsDocx.render).toHaveBeenCalledWith(
        expect.objectContaining({
          charterer: 'Legacy Roster Charterer Ltd.',
          commercialOperator:
            'Legacy Roster Charterer Ltd.\nReference: LEGACY-REF\nProforma: LEGACY-PROFORMA',
        }),
      );
    });
  });

  it('deduplicates terminal delivery and its archived envelope across To, Cc and Bcc', async () => {
    mockPrisma.pedr.findUnique.mockResolvedValue({
      id: 'pedr-1',
      nomination: { branch: { emails: [' TO@example.test ', 'branch@example.test'] } },
    });
    mockPrisma.emailDispatch.create.mockResolvedValue({ id: 'dispatch-1' });
    mockPrisma.emailDispatch.update.mockResolvedValue({ id: 'dispatch-1', sentAt: NOW });
    await service.sendEmail(
      NOM_ID,
      {
        subDocType: 'ETA_TERMINAL',
        subject: 'Terminal notice',
        bodyText: 'Body',
        toAddresses: ['to@example.test', 'TO@example.test'],
        ccAddresses: ['to@example.test', 'cc@example.test'],
        bccAddresses: ['CC@example.test', 'bcc@example.test', 'BCC@example.test'],
        attachmentIds: [],
      },
      USER_ID,
    );
    expect(mockEmailService.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: ['to@example.test'],
        cc: ['cc@example.test', 'branch@example.test'],
        bcc: ['bcc@example.test'],
      }),
    );
    expect(mockPrisma.emailDispatch.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          toAddresses: ['to@example.test'],
          ccAddresses: ['cc@example.test', 'branch@example.test'],
          bccAddresses: ['bcc@example.test'],
        }),
      }),
    );
  });

  describe('approved nomination routing defaults', () => {
    const group = (id: string, email: string) => ({
      id,
      name: id,
      members: [{ email, displayName: null }],
    });
    beforeEach(() => {
      mockPrisma.user.findUnique.mockResolvedValue(null);
      mockPrisma.pedr.findUnique.mockResolvedValue({ etaRecord: null });
      mockEmailTemplateService.render.mockResolvedValue({ subject: 'QA', bodyText: 'QA body' });
    });
    it.each(['ETA_REQUEST', 'ETA_REPLY', 'PREARRIVAL'])(
      'uses a linked captain and explicitly assigned always-copy group on %s',
      async (action) => {
        mockPrisma.nomination.findUnique.mockResolvedValue(
          composeNomination({
            masterContact: {
              name: 'QA Master',
              emails: [' captain@example.test ', 'CAPTAIN@example.test'],
            },
            shipParticular: {
              name: 'QA Vessel',
              emails: ['bridge@example.test'],
              owner: null,
              operator: null,
            },
            alwaysCopyGroup: {
              ...group('copy', 'always@example.test'),
              members: [{ email: 'always@example.test' }, { email: 'CAPTAIN@example.test' }],
            },
          }),
        );
        const result = await service.getComposeData(NOM_ID, action, 'agent@example.test');
        expect(result.toAddresses).toEqual(['captain@example.test']);
        expect(result.ccAddresses).toEqual(['ops@navieramar.com', 'always@example.test']);
      },
    );
    it('falls back to vessel inboxes when the linked contact has no email, without name matching', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          masterContact: { name: 'Captain Without Mail', emails: [] },
          shipParticular: {
            name: 'QA Vessel',
            emails: ['bridge@example.test'],
            owner: null,
            operator: null,
          },
        }),
      );
      expect(
        (await service.getComposeData(NOM_ID, 'ETA_REPLY', 'agent@example.test')).toAddresses,
      ).toEqual(['bridge@example.test']);
    });
    it('keeps another nomination on shared defaults and restores them when an override is cleared', async () => {
      const shared = group('shared', 'shared@example.test');
      const override = group('override', 'override@example.test');
      const original = {
        clientId: null,
        chartererId: null,
        shipParticular: { operatorId: null, emails: ['bridge@example.test'] },
        nominationClients: [
          {
            clientId: 'client-1',
            name: 'Shared Client',
            messageOrder: 1,
            client: { emailGroups: [{ slot: 'FIRST_MESSAGE', emailGroup: shared }] },
          },
        ],
      };
      mockPrisma.nomination.findUnique
        .mockResolvedValueOnce({ ...original, firstMessageGroup: override })
        .mockResolvedValueOnce(original)
        .mockResolvedValueOnce({ ...original, firstMessageGroup: null });
      expect((await service.clientEmailContext('nom-a')).messageGroups.map((g) => g.id)).toEqual([
        'override',
      ]);
      expect((await service.clientEmailContext('nom-b')).messageGroups.map((g) => g.id)).toEqual([
        'shared',
      ]);
      expect((await service.clientEmailContext('nom-a')).messageGroups.map((g) => g.id)).toEqual([
        'shared',
      ]);
      expect(mockPrisma.nomination.update).not.toHaveBeenCalled();
    });
    it('prints explicit nomination group overrides in instructions without changing shared groups', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue({
        ...nominationInstructionsFixture(),
        firstMessageGroup: group('First override', 'first-override@example.test'),
        alwaysCopyGroup: group('Copy override', 'copy-override@example.test'),
      });
      await service.generateNominationInstructions(NOM_ID);
      expect(mockNominationInstructionsDocx.render).toHaveBeenCalledWith(
        expect.objectContaining({
          firstMessage: 'first-override@example.test',
          ccMessage: 'copy-override@example.test',
        }),
      );
    });
    it('enforces saved always-copy recipients in the delivered and archived envelope', async () => {
      mockPrisma.pedr.findUnique.mockResolvedValue({
        id: 'pedr-1',
        nomination: {
          branch: { emails: ['branch@example.test', 'captain@example.test'] },
          alwaysCopyGroup: {
            ...group('copy', 'always@example.test'),
            members: [{ email: 'always@example.test' }, { email: 'captain@example.test' }],
          },
        },
      });
      mockPrisma.emailDispatch.create.mockResolvedValue({ id: 'dispatch-1' });
      mockPrisma.emailDispatch.update.mockResolvedValue({ id: 'dispatch-1', sentAt: NOW });
      await service.sendEmail(
        NOM_ID,
        {
          subDocType: 'ETA_REPLY',
          subject: 'QA',
          bodyText: 'QA',
          toAddresses: ['captain@example.test'],
          ccAddresses: [],
          bccAddresses: ['ALWAYS@example.test'],
          attachmentIds: [],
        },
        USER_ID,
      );
      expect(mockEmailService.send).toHaveBeenCalledWith(
        expect.objectContaining({
          to: ['captain@example.test'],
          cc: ['always@example.test', 'branch@example.test'],
          bcc: [],
        }),
      );
      expect(mockPrisma.emailDispatch.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            ccAddresses: ['always@example.test', 'branch@example.test'],
          }),
        }),
      );
    });
    it('stores the chosen contact name and clears a link when the captain name is manually changed', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue({
        ...mockNomBase,
        master: 'Old Captain',
        masterContactId: 'old-contact',
      });
      mockPrisma.nomination.update.mockResolvedValue(mockNomBase);
      mockPrisma.contact.findUnique.mockResolvedValue({ name: 'Selected Captain' });
      await service.update(
        NOM_ID,
        { masterContactId: 'new-contact', master: 'Untrusted label' },
        USER_ID,
      );
      expect(mockPrisma.nomination.update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            master: 'Selected Captain',
            masterContactId: 'new-contact',
          }),
        }),
      );
      await service.update(NOM_ID, { master: 'Manual Captain' }, USER_ID);
      expect(mockPrisma.nomination.update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ master: 'Manual Captain', masterContactId: null }),
        }),
      );
    });
  });

  describe('instruction-client defaults and overrides', () => {
    it.each([undefined, null, 'override-client'])(
      'defaults new nominations only when an instruction client was not supplied: %s',
      async (clientId) => {
        mockPrisma.$transaction.mockImplementation(
          async (fn: (tx: typeof mockPrisma) => Promise<unknown>) => fn(mockPrisma),
        );
        mockPrisma.nomination.create.mockResolvedValue(mockNomBase);
        mockPrisma.pedr.create.mockResolvedValue({ id: 'pedr-1' });
        await service.create(
          {
            shipParticularId: 'clship0000000001',
            branchId: 'clbranch000000001',
            chartererId: 'charterer-client',
            clientId,
            dateNominated: NOW,
            parcels: [],
            emailTo: [],
            emailCc: [],
            emailBcc: [],
            kind: 'SN',
            nominationType: 'FULL_AGENCY',
          },
          USER_ID,
        );
        expect(mockPrisma.nomination.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              clientId: clientId === undefined ? 'charterer-client' : clientId,
            }),
          }),
        );
      },
    );
    it.each([
      ['old-charterer', 'new-charterer'],
      ['override-client', 'override-client'],
    ])(
      'changing Charterers preserves a distinct right-side override (%s)',
      async (existingClient, expected) => {
        mockPrisma.nomination.findUnique.mockResolvedValue({
          ...mockNomBase,
          chartererId: 'old-charterer',
          clientId: existingClient,
        });
        mockPrisma.nomination.update.mockResolvedValue(mockNomBase);
        await service.update(NOM_ID, { chartererId: 'new-charterer' }, USER_ID);
        const call = mockPrisma.nomination.update.mock.calls.at(-1)![0];
        if (expected === 'override-client') expect(call.data).not.toHaveProperty('clientId');
        else expect(call.data.clientId).toBe(expected);
      },
    );
  });

  describe('list — derived status dispatches', () => {
    it('does not consider an interim SOF a final operational departure', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue({
        ...mockNomBase,
        pedr: { emailDispatches: [{ subDocType: 'SOF_INTERIM' }] },
        layDaysLast: new Date('2020-01-01'),
      });
      const result = await service.getById(NOM_ID);
      expect(result.status).not.toBe('FULL_AWAY');
    });

    beforeEach(() => {
      mockPrisma.nomination.findMany.mockResolvedValue([]);
      mockPrisma.nomination.count.mockResolvedValue(0);
    });

    it('filters active timesheets before counting and paginating', async () => {
      mockPrisma.sofTimesheet.findMany.mockResolvedValueOnce(
        ['All fast', 'Sailed full away', 'Anchored'].map((name, index) => ({
          nominationId: String(index),
          entries: [{ activity: { name }, occurredAt: new Date(0), order: 0 }],
        })),
      );
      await service.list({ page: 2, pageSize: 25, scope: 'active' });
      const call = mockPrisma.nomination.findMany.mock.calls.at(-1)![0];
      expect(call.skip).toBe(25);
      expect(call.where.AND[0].OR[0].AND).toEqual([
        { status: { not: 'CANCELLED' } },
        { id: { in: ['0', '2'] } },
      ]);
      expect(mockPrisma.nomination.count).toHaveBeenCalledWith({ where: call.where });
    });

    it('does not derive FULL_AWAY from a sent test SOF', async () => {
      await service.list({ page: 1, pageSize: 25, status: 'FULL_AWAY' } as never);

      const call = mockPrisma.nomination.findMany.mock.calls.at(-1) as [
        { where: Record<string, unknown> },
      ];
      const statusFilter = (call[0].where.AND as Array<Record<string, unknown>>)[0];
      const legacy = (statusFilter.OR as Array<{ AND: Array<Record<string, unknown>> }>)[1]!
        .AND[1]!;
      const fullAway = (legacy.AND as Array<Record<string, unknown>>)[1];
      const sofSent = (fullAway.AND as Array<Record<string, unknown>>)[0] as {
        pedr: { emailDispatches: { some: Record<string, unknown> } };
      };

      expect(sofSent.pedr.emailDispatches.some).toEqual(
        expect.objectContaining({
          subDocType: 'SOF',
          sentAt: { not: null },
          NOT: {
            subject: {
              startsWith: '***PRUEBA***',
              mode: 'insensitive',
            },
          },
        }),
      );
    });

    it('does not present sent test messages as lifecycle facts', async () => {
      await service.list({ page: 1, pageSize: 25 } as never);

      const call = mockPrisma.nomination.findMany.mock.calls.at(-1) as [
        {
          include: {
            pedr: {
              select: { emailDispatches: { where: Record<string, unknown> } };
            };
          };
        },
      ];

      expect(call[0].include.pedr.select.emailDispatches.where).toEqual(
        expect.objectContaining({
          sentAt: { not: null },
          NOT: {
            subject: {
              startsWith: '***PRUEBA***',
              mode: 'insensitive',
            },
          },
        }),
      );
    });
  });

  // -------------------------------------------------------------------------
  // list — date range
  //
  // dateNominated is a timestamptz while the filter is a calendar date. Using `lte: dateTo`
  // resolved to midnight, so anything recorded later on the end date itself was silently
  // dropped — a nomination dated 12 Jun 09:00 vanished from a "to 12 Jun" filter.
  // -------------------------------------------------------------------------
  describe('list — date range', () => {
    beforeEach(() => {
      mockPrisma.nomination.findMany.mockResolvedValue([]);
      mockPrisma.nomination.count.mockResolvedValue(0);
    });

    const whereFromLastCall = (): Record<string, unknown> => {
      const call = mockPrisma.nomination.findMany.mock.calls.at(-1) as [
        { where: Record<string, unknown> },
      ];
      return call[0].where;
    };

    it('makes dateTo inclusive of the whole end day', async () => {
      await service.list({
        page: 1,
        pageSize: 25,
        dateTo: new Date('2026-06-12T00:00:00.000Z'),
      } as never);

      const range = whereFromLastCall().dateNominated as { lt: Date; lte?: Date };
      // Exclusive upper bound at the *next* midnight covers all of 12 June.
      expect(range.lt.toISOString()).toBe('2026-06-13T00:00:00.000Z');
      expect(range.lte).toBeUndefined();
    });

    it('keeps dateFrom as an inclusive lower bound', async () => {
      await service.list({
        page: 1,
        pageSize: 25,
        dateFrom: new Date('2026-06-10T00:00:00.000Z'),
      } as never);

      const range = whereFromLastCall().dateNominated as { gte: Date };
      expect(range.gte.toISOString()).toBe('2026-06-10T00:00:00.000Z');
    });

    it('applies both bounds together', async () => {
      await service.list({
        page: 1,
        pageSize: 25,
        dateFrom: new Date('2026-06-10T00:00:00.000Z'),
        dateTo: new Date('2026-06-12T00:00:00.000Z'),
      } as never);

      const range = whereFromLastCall().dateNominated as { gte: Date; lt: Date };
      expect(range.gte.toISOString()).toBe('2026-06-10T00:00:00.000Z');
      expect(range.lt.toISOString()).toBe('2026-06-13T00:00:00.000Z');
    });

    it('omits the date filter entirely when neither bound is given', async () => {
      await service.list({ page: 1, pageSize: 25 } as never);

      expect(whereFromLastCall().dateNominated).toBeUndefined();
    });
  });
  // -------------------------------------------------------------------------
  // resolveNominatingParty — the acknowledgement email's "TO:" line
  //
  // The nominating company lives only in the client list. The four default rows
  // are auto-created blank on every nomination, so blanks must be skipped rather
  // than emitted as a bare "TO:". nominatedById is an internal user and is a last
  // resort only.
  // -------------------------------------------------------------------------
  describe('resolveNominatingParty', () => {
    const resolve = (
      clients: { type: string; name: string }[],
      nominatedBy: { displayName: string | null; email: string } | null = null,
    ): string =>
      (
        NominationsService as unknown as {
          resolveNominatingParty: (
            c: { type: string; name: string }[],
            n: { displayName: string | null; email: string } | null,
          ) => string;
        }
      ).resolveNominatingParty(clients, nominatedBy);

    it('prefers the charterer over other filled rows', () => {
      expect(
        resolve([
          { type: 'Shipper', name: 'Cargill S.A.' },
          { type: 'Charterer', name: 'Reliance Industries Limited' },
        ]),
      ).toBe('Reliance Industries Limited');
    });

    it('falls through the priority order when the charterer row is blank', () => {
      expect(
        resolve([
          { type: 'Charterer', name: '   ' },
          { type: 'Disponent Owner', name: 'Nordic Bulk Carriers AS' },
        ]),
      ).toBe('Nordic Bulk Carriers AS');
    });

    it('matches the type case-insensitively and trims the name', () => {
      expect(resolve([{ type: '  CHARTERER ', name: '  Bunge Uruguay S.A. ' }])).toBe(
        'Bunge Uruguay S.A.',
      );
    });

    it('uses any other filled row before falling back to a user', () => {
      expect(
        resolve([{ type: 'Receivers', name: 'SGS Uruguay S.A.' }], {
          displayName: 'Martin Silva',
          email: 'ops@portlog.local',
        }),
      ).toBe('SGS Uruguay S.A.');
    });

    it('defaults to nominatedById when no company is recorded', () => {
      expect(
        resolve([{ type: 'Charterer', name: '' }], {
          displayName: 'Martin Silva',
          email: 'ops@portlog.local',
        }),
      ).toBe('Martin Silva');
    });

    it('uses the user email when that user has no display name', () => {
      expect(resolve([], { displayName: null, email: 'ops@portlog.local' })).toBe(
        'ops@portlog.local',
      );
    });

    it('returns empty so the TO: line is omitted entirely', () => {
      expect(resolve([{ type: 'Charterer', name: '' }], null)).toBe('');
      expect(resolve([], null)).toBe('');
    });
  });

  // -------------------------------------------------------------------------
  // resolveClientByType — the pre-arrival letter's "Cc:" (operator) and its
  // "on behalf of Charterers …" clause read different slices of the same list.
  // -------------------------------------------------------------------------
  describe('resolveClientByType', () => {
    const svc = NominationsService as unknown as {
      resolveClientByType: (
        c: { type: string; name: string }[],
        priority: readonly string[],
      ) => string;
      OPERATOR_TYPES: readonly string[];
      CHARTERER_TYPES: readonly string[];
    };

    const operator = (clients: { type: string; name: string }[]) =>
      svc.resolveClientByType(clients, svc.OPERATOR_TYPES);
    const charterer = (clients: { type: string; name: string }[]) =>
      svc.resolveClientByType(clients, svc.CHARTERER_TYPES);

    it('picks the commercial operator ahead of the owner rows', () => {
      expect(
        operator([
          { type: 'Head Owner', name: 'Maran Tankers Management INC' },
          { type: 'Commercial Operator', name: 'Maran Tankers Ops Dpt' },
        ]),
      ).toBe('Maran Tankers Ops Dpt');
    });

    it('falls through to an owner row when no operator is named', () => {
      expect(
        operator([
          { type: 'Commercial Operator', name: '  ' },
          { type: 'Disponent Owner', name: 'Nordic Bulk Carriers AS' },
        ]),
      ).toBe('Nordic Bulk Carriers AS');
    });

    it('does not treat the charterer as the operator', () => {
      expect(operator([{ type: 'Charterer', name: 'Reliance Industries Limited' }])).toBe('');
    });

    it('resolves the charterer, time charter included', () => {
      expect(charterer([{ type: 'Charterer', name: 'Reliance Industries Limited' }])).toBe(
        'Reliance Industries Limited',
      );
      expect(charterer([{ type: 'Time Charter', name: 'Cargill S.A.' }])).toBe('Cargill S.A.');
    });

    it('does not treat the operator as the charterer', () => {
      expect(charterer([{ type: 'Commercial Operator', name: 'Maran Tankers Ops Dpt' }])).toBe('');
    });

    it('returns empty when nothing matches, so the line is dropped', () => {
      expect(operator([])).toBe('');
      expect(charterer([{ type: 'Shipper', name: 'Cargill S.A.' }])).toBe('');
    });
  });

  // -------------------------------------------------------------------------
  // sendEmail — the compose drawer posts plain text; the fixed-width layout of
  // a notice only survives a mail client if it is wrapped on the way out, and
  // the dispatch row has to archive the same copy that was mailed.
  // -------------------------------------------------------------------------
  describe('sendEmail', () => {
    const BODY = 'Ref: MT Maran Leo\nLaydays: Jul. 06th-10th, 2026';

    const input = (bodyText: string) => ({
      subDocType: 'NOR' as const,
      toAddresses: ['terminal@puerto.com'],
      ccAddresses: [],
      bccAddresses: [],
      subject: 'NOTICE OF READINESS — MT MARAN LEO',
      bodyText,
      attachmentIds: [],
    });

    beforeEach(() => {
      mockPrisma.pedr.findUnique.mockResolvedValue({ id: 'pedr-1' });
      mockPrisma.emailDispatch.create.mockResolvedValue({ id: 'disp-1' });
      mockPrisma.emailDispatch.update.mockResolvedValue({ id: 'disp-1' });
    });

    it('records operational updates distinctly and preserves the authored subject without lifecycle changes', async () => {
      await service.sendEmail(
        'nom-1',
        {
          ...input(BODY),
          subDocType: 'OPERATIONAL_UPDATE',
          subject: 'Operator-authored exact subject',
        },
        'user-1',
      );
      expect(mockPrisma.emailDispatch.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          subDocType: 'OPERATIONAL_UPDATE',
          subject: 'Operator-authored exact subject',
          generatedPdfExpected: false,
        }),
      });
      expect(mockEmailService.send).toHaveBeenCalledWith(
        expect.objectContaining({ subject: 'Operator-authored exact subject' }),
      );
      expect(mockPrisma.nomination.update).not.toHaveBeenCalled();
      expect(mockPrisma.nominationStatusHistory.create).not.toHaveBeenCalled();
      expect(mockPrisma.pedrStageHistory.create).not.toHaveBeenCalled();
    });

    it('wraps the plain-text body before it reaches SMTP', async () => {
      await service.sendEmail('nom-1', input(BODY), 'user-1');

      const { html } = mockEmailService.send.mock.calls[0][0] as { html: string };
      expect(html.startsWith('<pre style=')).toBe(true);
      // Line breaks intact — a flattened notice is the failure this guards.
      expect(html).toContain('Ref: MT Maran Leo\nLaydays: Jul. 06th-10th, 2026');
    });

    it('returns the persisted sent receipt including enforced recipients and actual HTML', async () => {
      mockPrisma.pedr.findUnique.mockResolvedValue({
        id: 'pedr-1',
        nomination: {
          branch: { emails: ['branch@example.test'], contactEmails: [], centralEmails: [] },
        },
      });
      const sentAt = new Date('2026-10-15T16:00:00Z');
      let recorded: Record<string, unknown> = {};
      mockPrisma.emailDispatch.create.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) => {
          recorded = { ...data, id: 'persisted-dispatch' };
          return recorded;
        },
      );
      mockPrisma.emailDispatch.update.mockImplementation(async () => ({ ...recorded, sentAt }));
      const receipt = await service.sendEmail('nom-1', input(BODY), 'user-1');
      expect(receipt).toEqual(
        expect.objectContaining({
          id: 'persisted-dispatch',
          generatedPdfExpected: false,
          sentAt,
          ccAddresses: ['branch@example.test'],
          bodyHtml: mockEmailService.send.mock.calls[0][0].html,
        }),
      );
    });

    it('archives exactly what was mailed', async () => {
      await service.sendEmail('nom-1', input(BODY), 'user-1');

      const { html } = mockEmailService.send.mock.calls[0][0] as { html: string };
      const created = mockPrisma.emailDispatch.create.mock.calls[0][0] as {
        data: { bodyHtml: string };
      };
      expect(created.data.bodyHtml).toBe(html);
    });

    it('preserves the edited signature and records the authenticated sending account', async () => {
      const edited = `${BODY}\nBest Regards,\nAgent One\nManually edited contact details`;
      await service.sendEmail('nom-1', input(edited), 'user-1');

      expect(mockEmailService.send.mock.calls[0][0].html).toContain(edited);
      expect(mockPrisma.emailDispatch.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ sentById: 'user-1' }),
        }),
      );
      expect(mockEmailTemplateService.render).not.toHaveBeenCalled();
    });

    it('enforces every branch email list at send time', async () => {
      mockPrisma.pedr.findUnique.mockResolvedValue({
        id: 'pedr-1',
        nomination: {
          branch: {
            emails: ['branch@example.com'],
            contactEmails: ['manager@example.com'],
            centralEmails: ['HQ@example.com', 'existing@example.com'],
          },
        },
      });

      await service.sendEmail(
        'nom-1',
        { ...input(BODY), ccAddresses: ['existing@example.com'] },
        'user-1',
      );

      expect(mockEmailService.send).toHaveBeenCalledWith(
        expect.objectContaining({
          cc: [
            'existing@example.com',
            'branch@example.com',
            'manager@example.com',
            'HQ@example.com',
          ],
        }),
      );
      expect(mockPrisma.emailDispatch.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            ccAddresses: [
              'existing@example.com',
              'branch@example.com',
              'manager@example.com',
              'HQ@example.com',
            ],
          }),
        }),
      );
    });

    it('leaves an already-wrapped body alone, so a re-send is not double-wrapped', async () => {
      const alreadyWrapped = '<pre style="font-family:monospace">Ref: MT Maran Leo</pre>';

      await service.sendEmail('nom-1', input(alreadyWrapped), 'user-1');

      const { html } = mockEmailService.send.mock.calls[0][0] as { html: string };
      expect(html).toBe(alreadyWrapped);
    });
  });

  describe('getComposeData — shared notice subject defaults', () => {
    it('uses the issued snapshot for new defaults while preserving custom saved subjects', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          businessReference: 'SN3140/26/PBO',
          correlative: 7,
          dateNominated: new Date('2027-01-01T00:00:00Z'),
          branch: BRANCH_FIXTURE,
        }),
      );
      const data = await service.getComposeData(NOM_ID, 'PREARRIVAL', 'agent@navieramar.com');
      expect(data.subject).toContain('SN3140/26/PBO');
      expect(data.subject).not.toContain('SN7/27/JSE');
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          businessReference: 'SN3140/26/PBO',
          subject: 'Historic subject SN7/26/JSE — preserve exactly',
        }),
      );
      const saved = await service.getComposeData(NOM_ID, 'PREARRIVAL', 'agent@navieramar.com');
      expect(saved.subject).toContain('Historic subject SN7/26/JSE — preserve exactly');
    });

    beforeEach(() => {
      const templates = new EmailTemplateService();
      mockEmailTemplateService.render.mockImplementation(
        (path: string, vars: Record<string, unknown>) => templates.render(path, vars),
      );
      mockPrisma.user.findUnique.mockResolvedValue(null);
      mockPrisma.pedr.findUnique.mockResolvedValue({ etaRecord: null });
    });

    afterEach(() => mockEmailTemplateService.render.mockReset());

    it('renders the actual pre-arrival subject with reference, true VOY and explicit agency SN', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          referenceNo: 'GLP7705642',
          vesselVoyageNumber: '005-26',
          voyageNumber: '21',
          administrativeSnOt: 'SN3092/26/MBO',
          shipParticular: { name: 'FOREVER' },
          opPort: { name: 'PDVSA PUERTO MIRANDA', emails: [] },
          branch: BRANCH_FIXTURE,
        }),
      );
      const result = await service.getComposeData(NOM_ID, 'PREARRIVAL', 'agent@example.test');
      expect(result.subject).toBe(
        'GLP7705642 FOREVER VOY. 005-26 - CALLING TO PDVSA PUERTO MIRANDA SN3092/26/MBO - Pre-Arrival Notification',
      );
      expect(lastTemplateVars()['sn_ot_ref']).toBe('SN3092/26/MBO');
      expect(lastTemplateVars()['voyage_no']).toBe('005-26');
    });

    it('uses TBC and the existing allocated reference when no actual VOY or agency override exists', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          voyageNumber: '21',
          correlative: 21,
          dateNominated: NOW,
          branch: BRANCH_FIXTURE,
        }),
      );
      const result = await service.getComposeData(NOM_ID, 'PREARRIVAL', 'agent@example.test');
      expect(result.subject).toBe(
        'HAKKAISAN VOY. TBC - CALLING TO PDVSA TAECJAA OFF-SHORE PLATFORM, JOSE SN21/26/JSE - Pre-Arrival Notification',
      );
      expect(result.subject).not.toContain('VOY. 21');
    });

    it('does not rewrite a saved custom or legacy base subject when current fields differ', async () => {
      const saved = 'Customer custom subject - Calling to Original Port SN1522/24/JSE';
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          subject: saved,
          vesselVoyageNumber: 'NEW-VOY',
          referenceNo: 'NEW-REF',
          administrativeSnOt: 'SN9999/26/MBO',
        }),
      );
      const result = await service.getComposeData(NOM_ID, 'PREARRIVAL', 'agent@example.test');
      expect(result.subject).toBe(`${saved} - Pre-Arrival Notification`);
      expect(mockPrisma.nomination.update).not.toHaveBeenCalled();
      expect(mockPrisma.emailDispatch.update).not.toHaveBeenCalled();
    });
  });

  describe('getComposeData — authenticated personal signatures', () => {
    const users = {
      'agent-one': {
        email: 'one@example.test',
        displayName: 'Agent One',
        jobTitle: 'Shipping Agent',
        mobile: '+58 111',
        phone: '+58 112',
        fax: null,
      },
      'agent-two': {
        email: 'two@example.test',
        displayName: 'Agent Two',
        jobTitle: 'Supervisor',
        mobile: '+58 221',
        phone: '+58 222',
        fax: null,
      },
    };
    const request = (sub: string): { user: RequestUser } => ({
      // Both tokens carry an old shared mailbox address. It must never choose
      // the author; only the authenticated account ID identifies that person.
      user: { sub, email: 'old-shared@example.test', role: 'OPS', permissions: [] },
    });

    beforeEach(() => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          branch: { ...BRANCH_FIXTURE, emails: ['shared-branch@example.test'] },
        }),
      );
      mockPrisma.user.findUnique.mockImplementation(
        async ({ where }: { where: { id?: string } }) =>
          where.id ? (users[where.id as keyof typeof users] ?? null) : null,
      );
      mockPrisma.pedr.findUnique.mockResolvedValue({ etaRecord: null });
      const templates = new EmailTemplateService();
      mockEmailTemplateService.render.mockImplementation(templates.render.bind(templates));
    });

    it('renders each authenticated person in the unchanged signature with the same branch mailbox', async () => {
      const controller = new NominationsController(service);
      const one = await controller.getComposeData(NOM_ID, 'ETA_TERMINAL', {}, request('agent-one'));
      const two = await controller.getComposeData(NOM_ID, 'ETA_TERMINAL', {}, request('agent-two'));

      for (const [data, own, other] of [
        [one, users['agent-one'], users['agent-two']],
        [two, users['agent-two'], users['agent-one']],
      ] as const) {
        expect(data.bodyText).toContain(`Best Regards,\n\n${own.displayName}\n${own.jobTitle}`);
        expect(data.bodyText).toContain(`💬 ${own.mobile} / ${own.phone}`);
        expect(data.bodyText).toContain('✉️ shared-branch@example.test');
        expect(data.bodyText).toContain('OPERATIONAL MATTERS: shared-branch@example.test');
        expect(data.bodyText).not.toContain(other.displayName);
        expect(data.bodyText).not.toContain(own.email);
        expect(data.bodyText).not.toContain('old-shared@example.test');
        expect(data.ccAddresses).toContain('shared-branch@example.test');
      }
      expect(one.toAddresses).toEqual(two.toAddresses);
    });

    it('uses the current profile email when a branch mailbox is absent, despite stale token email', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(composeNomination());
      const controller = new NominationsController(service);
      const data = await controller.getComposeData(
        NOM_ID,
        'ETA_TERMINAL',
        {},
        request('agent-one'),
      );
      expect(data.bodyText).toContain('✉️ one@example.test');
      expect(data.bodyText).not.toContain('old-shared@example.test');
    });

    it.each(['PLC', 'PLC.'])(
      'changes only the personal name in the approved %s signature',
      async (code) => {
        mockPrisma.nomination.findUnique.mockResolvedValue(
          composeNomination({
            branch: {
              ...BRANCH_FIXTURE,
              code,
              emails: ['plc@navieramar.com', 'plcmgr@navieramar.com', 'cc-only@example.test'],
              address: 'Unapproved address',
              mobile24h: 'Unapproved phone',
            },
          }),
        );
        const controller = new NominationsController(service);
        const one = await controller.getComposeData(
          NOM_ID,
          'ETA_TERMINAL',
          {},
          request('agent-one'),
        );
        const two = await controller.getComposeData(
          NOM_ID,
          'ETA_TERMINAL',
          {},
          request('agent-two'),
        );
        const signature = (text: string) => text.slice(text.indexOf('BEST REGARDS'));
        const first = signature(one.bodyText);
        const second = signature(two.bodyText);
        expect(first).toContain('Agent One\nAGENT\nSERVICIOS NAVIERAMAR, C.A. (As Agents Only)');
        expect(first).toContain('Puerto La Cruz and Jose Branch Office');
        expect(first).toContain(
          'Covering/Attending: Pequiven, TAECJAA, Jose Petrochemical, Jose Cryogenic Terminal, Guaraguao, Pertigalete, and BOLIPUERTOS Guanta.',
        );
        expect(first).toContain(
          'Address: Avenida Alberto Ravell, Edif. Cámara de Comercio, Piso 6.\nPuerto La Cruz, Edo. Anzoátegui, Venezuela.',
        );
        expect(first).toContain('Mobile 24 hrs: +58- 414.2260701');
        expect(first).toContain('Email: plc@navieramar.com, plcmgr@navieramar.com');
        expect(first.replace('Agent One', '<name>')).toBe(second.replace('Agent Two', '<name>'));
        for (const value of [
          'Shipping Agent',
          'Supervisor',
          '+58 111',
          '+58 221',
          'Unapproved',
          'cc-only@example.test',
        ]) {
          expect(first).not.toContain(value);
        }
        expect(one.ccAddresses).toContain('cc-only@example.test');
      },
    );

    it('refuses an absent authenticated profile instead of attributing it to the token email', async () => {
      const controller = new NominationsController(service);
      await expect(
        controller.getComposeData(NOM_ID, 'ETA_TERMINAL', {}, request('deleted-user')),
      ).rejects.toThrow(UnauthorizedException);
      expect(mockEmailTemplateService.render).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // getComposeData — recipients
  //
  // Every notice defaults to the nomination's own list, which is the client's.
  // "ETA — Send to Terminal" and the NOR are the exceptions: both go to the
  // shipper and the terminal. They were going to the client until 2 Aug 2026,
  // because compose returned nomination.emailTo for every type. Every action
  // copies every address configured on the branch.
  // -------------------------------------------------------------------------
  describe('operational update drafts', () => {
    beforeEach(() => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({ subject: 'SAVED BUSINESS REFERENCE' }),
      );
      mockPrisma.user.findUnique.mockResolvedValue(null);
      mockEmailTemplateService.render.mockImplementation(
        async (_path: string, vars: Record<string, unknown>) => ({
          subject: vars.operational_update_subject,
          bodyText: 'operational body',
        }),
      );
    });
    it('requires an explicit state rather than inferring it from nomination status', async () => {
      await expect(
        service.getComposeData(NOM_ID, 'OPERATIONAL_UPDATE', 'agent@example.test'),
      ).rejects.toThrow('Choose Anchor or Alongside');
    });
    it.each([
      ['ANCHOR', 'Update at Anchor'],
      ['ALONGSIDE', 'Update at Alongside'],
    ] as const)('builds %s with rounded subject and exact body timestamp', async (mode, label) => {
      const data = await service.getComposeData(
        NOM_ID,
        'OPERATIONAL_UPDATE',
        'agent@example.test',
        {
          mode,
          at: '2026-11-24T10:05:00Z',
          automatic: 'true',
        },
      );
      expect(data.subject).toBe(`SAVED BUSINESS REFERENCE - ${label} 24.11.2026 06:10 Hrs`);
      expect(lastTemplateVars()).toMatchObject({ update_date: '24.11.2026', update_time: '06:05' });
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
      expect(mockPrisma.nomination.update).not.toHaveBeenCalled();
    });
    it('honors an operator-entered exact timestamp', async () => {
      const data = await service.getComposeData(
        NOM_ID,
        'OPERATIONAL_UPDATE',
        'agent@example.test',
        {
          mode: 'ALONGSIDE',
          at: '2026-11-24T10:05:00Z',
          automatic: 'false',
        },
      );
      expect(data.subject).toContain('06:05 Hrs');
    });

    it.each([
      ['ANCHOR', 'at anchor'],
      ['ALONGSIDE', 'alongside without cargo operations'],
    ] as const)(
      'puts the exact %s status below Remarks and before the signature',
      async (mode, status) => {
        mockPrisma.sofTimesheet.findUnique.mockResolvedValue({
          entries: [
            {
              occurredAt: new Date('2026-11-30T19:00:00Z'),
              activity: { name: 'Actual log event' },
              comment: null,
            },
          ],
          cargoEstimates: { etc: '2026-12-01T01:00', etdBerth: null, etd: null },
        });
        const realTemplates = new EmailTemplateService();
        mockEmailTemplateService.render.mockImplementation(
          (...args: Parameters<EmailTemplateService['render']>) => realTemplates.render(...args),
        );
        const data = await service.getComposeData(
          NOM_ID,
          'OPERATIONAL_UPDATE',
          'agent@example.test',
          { mode, at: '2026-11-30T20:05:00Z', automatic: 'true' },
        );
        const remark = `As at Nov-30th 16:05 Hrs local time, the vessel is ${status}.`;
        expect(data.bodyText).toContain(`Remarks:\n${remark}`);
        expect(data.bodyText.split('As at ')).toHaveLength(2);
        expect(data.bodyText.indexOf('Actual log event')).toBeLessThan(
          data.bodyText.indexOf('ETC (Subject to Change'),
        );
        expect(data.bodyText.indexOf('ETC (Subject to Change')).toBeLessThan(
          data.bodyText.indexOf('Remarks:'),
        );
        expect(data.bodyText.indexOf(remark)).toBeLessThan(data.bodyText.indexOf('Best Regards,'));
        expect(data.subject).toContain('30.11.2026 16:10 Hrs');
        expect(mockPrisma.nomination.update).not.toHaveBeenCalled();
        expect(mockPrisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it('keeps the unrounded agency day in the remark when the automatic subject crosses New Year', async () => {
      const realTemplates = new EmailTemplateService();
      mockEmailTemplateService.render.mockImplementation(
        (...args: Parameters<EmailTemplateService['render']>) => realTemplates.render(...args),
      );
      const data = await service.getComposeData(
        NOM_ID,
        'OPERATIONAL_UPDATE',
        'agent@example.test',
        { mode: 'ANCHOR', at: '2027-01-01T03:55:00Z', automatic: 'true' },
      );
      expect(data.subject).toContain('01.01.2027 00:00 Hrs');
      expect(data.bodyText).toContain('As at Dec-31st 23:55 Hrs local time');
      expect(data.bodyText).not.toContain('As at Jan-01st');
    });

    it.each([
      ['OPERATIONAL_UPDATE', 'ANCHOR'],
      ['OPERATIONAL_UPDATE', 'ALONGSIDE'],
      ['SOF', undefined],
      ['SOF_INTERIM', undefined],
    ] as const)(
      'renders %s %s estimates after all actual log events without saving events',
      async (action, mode) => {
        const sof = {
          entries: [
            {
              occurredAt: new Date('2026-11-30T10:00:00Z'),
              activity: { name: 'Pilot On Board' },
              comment: 'First actual event',
            },
            {
              occurredAt: new Date('2026-11-30T12:00:00Z'),
              activity: { name: 'All Fast' },
              comment: 'Last actual event',
            },
          ],
          cargoEstimates: {
            etc: '2026-12-01T01:00',
            etdBerth: '2026-12-01T06:00',
            etd: '2026-12-01T12:00',
          },
          includeBunkersDraftParcel: false,
          includeBillShipFigures: false,
          includeLettersRemarks: false,
          includeSlopBunkers: false,
        };
        const original = JSON.stringify(sof);
        mockPrisma.sofTimesheet.findUnique.mockResolvedValue(sof);
        const realTemplates = new EmailTemplateService();
        mockEmailTemplateService.render.mockImplementation(
          (...args: Parameters<EmailTemplateService['render']>) => realTemplates.render(...args),
        );
        const composed = await service.getComposeData(
          NOM_ID,
          action,
          'agent@example.test',
          mode ? { mode, at: '2026-11-30T15:00:00Z' } : {},
        );
        const body = composed.bodyText;
        expect(body.indexOf('Log-.')).toBeLessThan(body.indexOf('First actual event'));
        expect(body.indexOf('First actual event')).toBeLessThan(body.indexOf('Last actual event'));
        expect(body.indexOf('Last actual event')).toBeLessThan(
          body.indexOf('Dec-01st, 2026 01:00 ETC'),
        );
        for (const line of [
          'Dec-01st, 2026 01:00 ETC (Subject to Change Due To Operational Rate / Stoppages)',
          'Dec-01st, 2026 06:00 ETD From Berth (Subject to Change Due To Port Movements / Weather Conditions)',
          'Dec-01st, 2026 12:00 ETD (Subject to Change)',
        ])
          expect(body.split(line)).toHaveLength(2);
        expect(body.indexOf('12:00 ETD')).toBeLessThan(body.indexOf('Best Regards,'));
        expect(JSON.stringify(sof)).toBe(original);
        expect(mockPrisma.$transaction).not.toHaveBeenCalled();
        expect(mockPrisma.nomination.update).not.toHaveBeenCalled();
      },
    );

    it('omits missing estimates and can render a partial estimate without actual events', async () => {
      mockPrisma.sofTimesheet.findUnique.mockResolvedValue({
        entries: [],
        cargoEstimates: { etc: null, etdBerth: null, etd: '2026-12-01T12:00' },
      });
      const realTemplates = new EmailTemplateService();
      mockEmailTemplateService.render.mockImplementation(
        (...args: Parameters<EmailTemplateService['render']>) => realTemplates.render(...args),
      );
      const composed = await service.getComposeData(
        NOM_ID,
        'OPERATIONAL_UPDATE',
        'agent@example.test',
        { mode: 'ANCHOR', at: '2026-11-30T15:00:00Z' },
      );
      expect(composed.bodyText).toMatch(/Log-\.\s+Dec-01st, 2026 12:00 ETD \(Subject to Change\)/);
      expect(composed.bodyText).not.toContain('ETD From Berth');
      expect(composed.bodyText).not.toContain(' ETC ');
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('getComposeData — recipients', () => {
    it.each([
      { vesselVoyageNumber: '005-26', expected: '005-26' },
      { vesselVoyageNumber: null, expected: 'TBC' },
      { vesselVoyageNumber: undefined, expected: 'TBC' },
    ])(
      'uses explicit VOY $expected rather than the legacy sequence in template data',
      async ({ vesselVoyageNumber, expected }) => {
        mockPrisma.nomination.findUnique.mockResolvedValue(
          composeNomination({ voyageNumber: '21', vesselVoyageNumber }),
        );
        await service.getComposeData(NOM_ID, 'PREARRIVAL', 'agent@navieramar.com');
        expect(lastTemplateVars().voyage_no).toBe(expected);
      },
    );

    beforeEach(() => {
      mockPrisma.user.findUnique.mockResolvedValue(null);
      mockPrisma.pedr.findUnique.mockResolvedValue({ etaRecord: null });
      mockEmailTemplateService.render.mockResolvedValue({
        subject: null,
        bodyText: 'body',
        bodyHtml: '<pre>body</pre>',
      });
    });

    it('addresses the terminal notice to the terminal and the shipper', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(composeNomination());

      const data = await service.getComposeData(NOM_ID, 'ETA_TERMINAL', 'agent@navieramar.com');

      expect(data.toAddresses).toEqual([...TERMINAL_EMAILS, ...SHIPPER_EMAILS]);
      // Terminal addresses appear in To only; nomination defaults go to Cc.
      expect(data.ccAddresses).toEqual(['charterer@ril.com', 'ops@navieramar.com']);
    });

    it('removes terminal addresses from Cc when they already appear in To', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          emailCc: ['ops@navieramar.com', 'OPS@TAECJAA.COM'],
          opPort: {
            name: 'PDVSA TAECJAA OFF-SHORE PLATFORM, JOSE',
            emails: ['ops@taecjaa.com', 'loadingmaster@taecjaa.com'],
          },
        }),
      );

      const data = await service.getComposeData(NOM_ID, 'ETA_TERMINAL', 'agent@navieramar.com');

      expect(data.toAddresses).toEqual([
        'ops@taecjaa.com',
        'loadingmaster@taecjaa.com',
        ...SHIPPER_EMAILS,
      ]);
      expect(data.ccAddresses).toEqual(['charterer@ril.com', 'ops@navieramar.com']);
    });

    it('uses the newly saved operating terminal without carrying over the previous terminal', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          opPort: {
            name: 'Terminal A',
            emails: ['a@terminal.test'],
            terminalContacts: [
              { recipientType: 'CC', user: { email: 'cc-a@terminal.test' } },
              { recipientType: 'BCC', user: { email: 'bcc-a@terminal.test' } },
            ],
          },
        }),
      );
      const before = await service.getComposeData(NOM_ID, 'ETA_TERMINAL', 'agent@navieramar.com');
      expect(before.toAddresses).toContain('a@terminal.test');

      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          opPort: {
            name: 'Terminal B',
            emails: [' b@terminal.test ', 'B@terminal.test'],
            terminalContacts: [
              { recipientType: 'TO', user: { email: 'B@terminal.test' } },
              { recipientType: 'CC', user: { email: 'cc-b@terminal.test' } },
              { recipientType: 'CC', user: { email: 'CC-B@terminal.test' } },
              { recipientType: 'BCC', user: { email: 'bcc-b@terminal.test' } },
              { recipientType: 'BCC', user: { email: 'BCC-B@terminal.test' } },
            ],
          },
        }),
      );
      const after = await service.getComposeData(NOM_ID, 'ETA_TERMINAL', 'agent@navieramar.com');
      expect(after.toAddresses).toEqual(['b@terminal.test', ...SHIPPER_EMAILS]);
      expect(after.ccAddresses).toEqual([
        'charterer@ril.com',
        'ops@navieramar.com',
        'cc-b@terminal.test',
      ]);
      expect(after.bccAddresses).toEqual(['bcc-b@terminal.test']);
      expect([...after.toAddresses, ...after.ccAddresses, ...after.bccAddresses]).not.toEqual(
        expect.arrayContaining(['a@terminal.test']),
      );
      expect(after.ccAddresses).not.toContain('cc-a@terminal.test');
      expect(after.bccAddresses).not.toContain('bcc-a@terminal.test');
    });

    it('does not copy operating-port emails on the NOR', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(composeNomination());

      const data = await service.getComposeData(NOM_ID, 'NOR', 'agent@navieramar.com');

      expect(data.toAddresses).toEqual([...TERMINAL_EMAILS, ...SHIPPER_EMAILS]);
      expect(data.ccAddresses).toEqual(['charterer@ril.com', 'ops@navieramar.com']);
    });

    it('places user-backed terminal contacts in their configured envelope fields', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          opPort: {
            name: 'PDVSA TAECJAA OFF-SHORE PLATFORM, JOSE',
            emails: [],
            terminalContacts: [
              { recipientType: 'TO', user: { email: 'master@terminal.test' } },
              { recipientType: 'CC', user: { email: 'documents@terminal.test' } },
              { recipientType: 'BCC', user: { email: 'audit@terminal.test' } },
            ],
          },
        }),
      );

      const data = await service.getComposeData(NOM_ID, 'ETA_TERMINAL', 'agent@navieramar.com');

      expect(data.toAddresses).toEqual(['master@terminal.test', ...SHIPPER_EMAILS]);
      expect(data.ccAddresses).toEqual([
        'charterer@ril.com',
        'ops@navieramar.com',
        'documents@terminal.test',
      ]);
      expect(data.bccAddresses).toEqual(['audit@terminal.test']);
    });

    it('does not write the terminal notice to the client', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(composeNomination());

      const data = await service.getComposeData(NOM_ID, 'ETA_TERMINAL', 'agent@navieramar.com');

      expect(data.toAddresses).not.toContain('charterer@ril.com');
    });

    it('drops an address registered on both the terminal and the shipper', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          nominationClients: [
            {
              type: 'Shipper',
              name: 'Cargill S.A.',
              // Same address as the terminal's, spelled differently.
              client: { name: 'Cargill S.A.', emails: ['Ops@TAECJAA.com'] },
            },
          ],
        }),
      );

      const data = await service.getComposeData(NOM_ID, 'ETA_TERMINAL', 'agent@navieramar.com');

      expect(data.toAddresses).toEqual(TERMINAL_EMAILS);
    });

    it('sends to the terminal alone when the shipper row is hand-typed', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          nominationClients: [{ type: 'Shipper', name: 'Some Trader Ltd', client: null }],
        }),
      );

      const data = await service.getComposeData(NOM_ID, 'ETA_TERMINAL', 'agent@navieramar.com');

      expect(data.toAddresses).toEqual(TERMINAL_EMAILS);
    });

    it('keeps defaults in Cc and requires an explicit To when no terminal or shipper is registered', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          opPort: { name: 'PDVSA TAECJAA OFF-SHORE PLATFORM, JOSE', emails: [] },
          nominationClients: [{ type: 'Shipper', name: '', client: null }],
        }),
      );

      const data = await service.getComposeData(NOM_ID, 'ETA_TERMINAL', 'agent@navieramar.com');

      expect(data.toAddresses).toEqual([]);
      expect(data.ccAddresses).toContain('charterer@ril.com');
    });

    it('leaves every other notice on the client list', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(composeNomination());

      const data = await service.getComposeData(NOM_ID, 'ACKNOWLEDGEMENT', 'agent@navieramar.com');

      expect(data.toAddresses).toEqual(['charterer@ril.com']);
    });

    it('addresses the NOR to the terminal and the shipper too', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(composeNomination());

      const data = await service.getComposeData(NOM_ID, 'NOR', 'agent@navieramar.com');

      expect(data.toAddresses).toEqual([...TERMINAL_EMAILS, ...SHIPPER_EMAILS]);
      expect(data.toAddresses).not.toContain('charterer@ril.com');
    });

    it('copies every branch email list on the terminal-addressed NOR', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          emailBcc: ['private@navieramar.com'],
          branch: {
            ...BRANCH_FIXTURE,
            emails: ['jse@navieramar.com'],
            contactEmails: ['manager@navieramar.com'],
            centralEmails: ['supervision@navieramar.com'],
          },
        }),
      );

      const data = await service.getComposeData(NOM_ID, 'NOR', 'agent@navieramar.com');

      expect(data.ccAddresses).toEqual([
        'charterer@ril.com',
        'ops@navieramar.com',
        'jse@navieramar.com',
        'manager@navieramar.com',
        'supervision@navieramar.com',
      ]);
      expect(data.bccAddresses).toEqual(['private@navieramar.com']);
    });

    it('copies every branch email list on ordinary client-addressed notices', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          branch: {
            ...BRANCH_FIXTURE,
            emails: ['jse@navieramar.com'],
            contactEmails: ['manager@navieramar.com'],
            centralEmails: ['supervision@navieramar.com', 'JSE@NAVIERAMAR.COM'],
          },
        }),
      );

      const data = await service.getComposeData(NOM_ID, 'PREARRIVAL', 'agent@navieramar.com');

      expect(data.ccAddresses).toEqual([
        'ops@navieramar.com',
        'jse@navieramar.com',
        'manager@navieramar.com',
        'supervision@navieramar.com',
      ]);
      expect(data.bccAddresses).toEqual([]);
    });

    it('deduplicates branch addresses already on a client-addressed notice', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          emailCc: ['ops@navieramar.com', 'JSE@NAVIERAMAR.COM'],
          branch: {
            ...BRANCH_FIXTURE,
            emails: ['jse@navieramar.com', 'agency@navieramar.com'],
          },
        }),
      );

      const data = await service.getComposeData(NOM_ID, 'ACKNOWLEDGEMENT', 'agent@navieramar.com');

      expect(data.ccAddresses).toEqual([
        'ops@navieramar.com',
        'JSE@NAVIERAMAR.COM',
        'agency@navieramar.com',
      ]);
    });

    it('addresses pre-arrival to the vessel captain', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          shipParticular: {
            name: 'HAKKAISAN',
            emails: ['master@hakkaisan.sat', 'OPS@NAVIERAMAR.COM'],
          },
        }),
      );

      const data = await service.getComposeData(NOM_ID, 'PREARRIVAL', 'agent@navieramar.com');

      expect(data.toAddresses).toEqual(['master@hakkaisan.sat', 'OPS@NAVIERAMAR.COM']);
      expect(data.ccAddresses).toEqual([]);
    });

    it('adds nothing when the branch has no addresses registered', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          branch: { ...BRANCH_FIXTURE, emails: [], centralEmails: [] },
        }),
      );

      const data = await service.getComposeData(NOM_ID, 'NOR', 'agent@navieramar.com');

      expect(data.ccAddresses).toEqual(['charterer@ril.com', 'ops@navieramar.com']);
      expect(data.bccAddresses).toEqual([]);
    });

    it("hands the template the shipper's name for the body CC line", async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(composeNomination());

      await service.getComposeData(NOM_ID, 'ETA_TERMINAL', 'agent@navieramar.com');

      expect(mockEmailTemplateService.render).toHaveBeenCalledWith(
        '01_prearrival/03_eta_forwarded_to_terminal.hbs',
        expect.objectContaining({ shipper_name: 'Cargill S.A.' }),
      );
    });
  });

  // -------------------------------------------------------------------------
  // getComposeData — the named parties in a notice header
  //
  // The agency reads a notice header as companies, not mailboxes:
  //
  //     To: HAKKAISAN               Attn: Master Anjan Saini
  //     Cc: MOL India Private Limited
  //     Cc: Mitsui O.S.K. Lines, Ltd., Tokyo/CRAMO
  //     Cc: MOL Global Ship Management Pte Ltd
  // -------------------------------------------------------------------------
  describe('getComposeData — header parties', () => {
    /** A roster carrying all four owner/operator types plus the cargo side. */
    const ROSTER = [
      { type: 'Charterer', name: 'Reliance Industries Limited', client: null },
      { type: 'Commercial Operator', name: 'MOL India Private Limited', client: null },
      { type: 'Head Owner', name: 'Mitsui O.S.K. Lines, Ltd., Tokyo/CRAMO', client: null },
      { type: 'Technical Operator', name: 'MOL Global Ship Management Pte Ltd', client: null },
      // Auto-created and never filled in — must not print an empty Cc line.
      { type: 'Disponent Owner', name: '  ', client: null },
      {
        type: 'Shipper',
        name: 'Cargill S.A.',
        client: { name: 'Cargill S.A.', emails: SHIPPER_EMAILS },
      },
    ];

    beforeEach(() => {
      mockPrisma.user.findUnique.mockResolvedValue(null);
      mockPrisma.pedr.findUnique.mockResolvedValue({ etaRecord: null });
      mockEmailTemplateService.render.mockResolvedValue({
        subject: null,
        bodyText: 'body',
        bodyHtml: '<pre>body</pre>',
      });
    });

    it('keeps the nomination fallback ETA date and hours together when no ETA record exists', async () => {
      const etaDate = new Date(2026, 9, 16, 13, 45);
      mockPrisma.nomination.findUnique.mockResolvedValue(composeNomination({ etaDate }));
      await service.getComposeData(NOM_ID, 'ETA_TERMINAL', 'agent@navieramar.com');
      expect(lastTemplateVars()['eta_date']).toBeTruthy();
      expect(lastTemplateVars()['eta_time']).toBe('13:45');
    });

    it('composes ETA recaps from the supplied template with client recipients', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(composeNomination());
      const result = await service.getComposeData(NOM_ID, 'ETA_RECAP', 'agent@navieramar.com');
      expect(mockEmailTemplateService.render).toHaveBeenCalledWith(
        '01_prearrival/07_eta_recaps_and_nor.hbs',
        expect.objectContaining({ vessel_name: 'HAKKAISAN' }),
      );
      expect(result.toAddresses).toEqual(composeNomination().emailTo);
    });

    it('addresses the To line to the vessel, with the master in a fixed column', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({ master: 'Anjan Saini' }),
      );

      await service.getComposeData(NOM_ID, 'ETA_REQUEST', 'agent@navieramar.com');

      const toParties = String(lastTemplateVars()['to_parties']);
      expect(toParties.trimEnd()).toContain('HAKKAISAN');
      // Padded, not spaced: the Attn starts in the same column on every notice.
      expect(toParties.indexOf('Attn:')).toBe(24);
      expect(toParties).toContain('Attn: Master Anjan Saini');
      expect(lastTemplateVars()['master_attn']).toBe('Attn: Master Anjan Saini');
    });

    it('leaves the To line as the bare vessel when no master is recorded', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(composeNomination({ master: null }));

      await service.getComposeData(NOM_ID, 'ETA_REQUEST', 'agent@navieramar.com');

      // No trailing padding either — there is nothing for it to line up with.
      expect(lastTemplateVars()['to_parties']).toBe('HAKKAISAN');
      expect(lastTemplateVars()['master_attn']).toBe('');
    });

    it('writes one Cc line per owner/operator company, in roster order', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({ nominationClients: ROSTER }),
      );

      await service.getComposeData(NOM_ID, 'ETA_REQUEST', 'agent@navieramar.com');

      expect(lastTemplateVars()['cc_parties']).toBe(
        [
          'Cc: MOL India Private Limited',
          'Cc: Mitsui O.S.K. Lines, Ltd., Tokyo/CRAMO',
          'Cc: MOL Global Ship Management Pte Ltd',
        ].join('\n'),
      );
    });

    it('keeps the cargo side off the Cc lines', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({ nominationClients: ROSTER }),
      );

      await service.getComposeData(NOM_ID, 'ETA_REQUEST', 'agent@navieramar.com');

      const ccParties = String(lastTemplateVars()['cc_parties']);
      expect(ccParties).not.toContain('Reliance');
      expect(ccParties).not.toContain('Cargill');
    });

    it('lists a company named under two owner/operator types once', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          nominationClients: [
            { type: 'Head Owner', name: 'Mitsui O.S.K. Lines, Ltd.', client: null },
            // Same company, spelled with different case under a second type.
            { type: 'Technical Operator', name: 'MITSUI O.S.K. LINES, LTD.', client: null },
          ],
        }),
      );

      await service.getComposeData(NOM_ID, 'ETA_REQUEST', 'agent@navieramar.com');

      expect(lastTemplateVars()['cc_parties']).toBe('Cc: Mitsui O.S.K. Lines, Ltd.');
    });

    it('renders no Cc lines at all when the roster names no owner or operator', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(composeNomination());

      await service.getComposeData(NOM_ID, 'ETA_REQUEST', 'agent@navieramar.com');

      expect(lastTemplateVars()['cc_parties']).toBe('');
    });

    it('titles the notice with the countdown to the ETA', async () => {
      // 80 hours out — past the 96-hour mark, so the notice is the 72-hour one.
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({ etaDate: new Date(Date.now() + 80 * 3_600_000) }),
      );

      await service.getComposeData(NOM_ID, 'ETA_REQUEST', 'agent@navieramar.com');

      expect(lastTemplateVars()['eta_notice_label']).toBe('72 Hours ETA Notice');
    });

    it("passes the captain's message verbatim to the terminal ETA template", async () => {
      mockPrisma.pedr.findUnique.mockResolvedValue({
        etaRecord: {
          msgEta: null,
          etaNotify: null,
          etaNotifyOn: false,
          etpob: null,
          etpobOn: false,
          etb: null,
          etbOn: false,
          refMessage: null,
          captainMessage: 'ETA JOSE 31 AUG 1200 LT\nBEST REGARDS, MASTER',
        },
      });
      mockPrisma.nomination.findUnique.mockResolvedValue(composeNomination());

      await service.getComposeData(NOM_ID, 'ETA_TERMINAL', 'agent@navieramar.com');

      expect(lastTemplateVars()['captain_message']).toBe(
        'ETA JOSE 31 AUG 1200 LT\nBEST REGARDS, MASTER',
      );
    });

    it('counts from the latest ETA the captain notified', async () => {
      mockPrisma.pedr.findUnique.mockResolvedValue({
        etaRecord: {
          msgEta: null,
          // 50 hours out rounds down to the 48-hour threshold.
          etaNotify: new Date(Date.now() + 50 * 3_600_000),
          etaNotifyOn: true,
          etpob: null,
          etpobOn: false,
          etb: null,
          etbOn: false,
          refMessage: null,
        },
      });
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({ etaDate: new Date(Date.now() + 80 * 3_600_000) }),
      );

      await service.getComposeData(NOM_ID, 'ETA_REPLY', 'agent@navieramar.com');

      expect(lastTemplateVars()['eta_notice_label']).toBe('48 Hours ETA Notice');
    });

    it('states an unqualified notice when no ETA is recorded at all', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(composeNomination({ etaDate: null }));

      await service.getComposeData(NOM_ID, 'ETA_REQUEST', 'agent@navieramar.com');

      // Not '' — the subject is built as "<ref> - <label>", so an empty label
      // left a dangling " - " on the face of the mail.
      expect(lastTemplateVars()['eta_notice_label']).toBe('ETA Notice');
    });

    it('fills the terminal notice Operation line with the parcel figures', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          parcels: [
            {
              operation: 'Load',
              quantity: 755553,
              unit: 'BBLS',
              product: 'Merey 16 Crude Oil',
            },
            { operation: 'Load', quantity: 250000, unit: 'BBLS', product: 'Merey 20 Crude Oil' },
          ],
        }),
      );

      await service.getComposeData(NOM_ID, 'ETA_TERMINAL', 'agent@navieramar.com');

      expect(lastTemplateVars()['operation']).toBe(
        'Load 755,553.00 BBLS Merey 16 Crude Oil; Load 250,000.00 BBLS Merey 20 Crude Oil',
      );
    });

    it('leaves the Operation line bare on notices that do not carry figures', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          parcels: [
            { operation: 'Load', quantity: 755553, unit: 'BBLS', product: 'Merey 16 Crude Oil' },
          ],
        }),
      );

      await service.getComposeData(NOM_ID, 'PREARRIVAL', 'agent@navieramar.com');

      expect(lastTemplateVars()['operation']).toBe('Load');
    });
  });

  // -------------------------------------------------------------------------
  // getComposeData — the two notices exchanged with the bridge
  //
  // ETA_REQUEST and ETA_REPLY are the master's own correspondence: they are
  // mailed to the ship and copied to the companies operating her, never to the
  // charterer whose addresses the nomination's list holds.
  // -------------------------------------------------------------------------
  describe('getComposeData — the master-addressed notices', () => {
    const VESSEL = {
      name: 'HAKKAISAN',
      emails: ['master@hakkaisan.sat'],
      owner: {
        name: 'Mitsui O.S.K. Lines, Ltd.',
        // An Owner has no address column — its contacts are the only way in.
        contacts: [{ emails: ['chartering@mol.co.jp'] }],
      },
      operator: {
        name: 'MOL Global Ship Management Pte Ltd',
        emails: ['ops@molgsm.sg'],
        contactLinks: [{ contact: { emails: ['duty@molgsm.sg'] } }],
      },
    };

    beforeEach(() => {
      mockPrisma.user.findUnique.mockResolvedValue(null);
      mockPrisma.pedr.findUnique.mockResolvedValue({ etaRecord: null });
      mockEmailTemplateService.render.mockResolvedValue({
        subject: null,
        bodyText: 'body',
        bodyHtml: '<pre>body</pre>',
      });
    });

    it("writes the ETA request to the vessel's own address", async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({ shipParticular: VESSEL }),
      );

      const data = await service.getComposeData(NOM_ID, 'ETA_REQUEST', 'agent@navieramar.com');

      expect(data.toAddresses).toEqual(['master@hakkaisan.sat']);
      expect(data.toAddresses).not.toContain('charterer@ril.com');
    });

    it('copies the owner and the operator instead of the charterer', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({ shipParticular: VESSEL }),
      );

      const data = await service.getComposeData(NOM_ID, 'ETA_REQUEST', 'agent@navieramar.com');

      expect(data.ccAddresses).toEqual(['ops@molgsm.sg', 'duty@molgsm.sg', 'chartering@mol.co.jp']);
      expect(data.ccAddresses).not.toContain('ops@navieramar.com');
    });

    it('addresses the reply to the master the same way', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({ shipParticular: VESSEL }),
      );

      const data = await service.getComposeData(NOM_ID, 'ETA_REPLY', 'agent@navieramar.com');

      expect(data.toAddresses).toEqual(['master@hakkaisan.sat']);
      expect(data.ccAddresses).toContain('ops@molgsm.sg');
    });

    it.each(['ETA_REQUEST', 'PREARRIVAL'])(
      'leaves %s To empty when no vessel or captain inbox is registered',
      async (action) => {
        mockPrisma.nomination.findUnique.mockResolvedValue(
          composeNomination({ shipParticular: { ...VESSEL, emails: [] } }),
        );

        const data = await service.getComposeData(NOM_ID, action, 'agent@navieramar.com');

        expect(data.toAddresses).toEqual([]);
      },
    );

    it('keeps the client Cc when no owner or operator address is registered', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({ shipParticular: { ...VESSEL, owner: null, operator: null } }),
      );

      const data = await service.getComposeData(NOM_ID, 'ETA_REQUEST', 'agent@navieramar.com');

      expect(data.ccAddresses).toEqual(['ops@navieramar.com']);
    });

    it('copies every branch email list on master-addressed notices', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          shipParticular: VESSEL,
          branch: {
            ...BRANCH_FIXTURE,
            emails: ['jse@navieramar.com'],
            contactEmails: ['manager@navieramar.com'],
            centralEmails: ['supervision@navieramar.com'],
          },
        }),
      );

      const data = await service.getComposeData(NOM_ID, 'ETA_REPLY', 'agent@navieramar.com');

      expect(data.ccAddresses).toEqual([
        'ops@molgsm.sg',
        'duty@molgsm.sg',
        'chartering@mol.co.jp',
        'jse@navieramar.com',
        'manager@navieramar.com',
        'supervision@navieramar.com',
      ]);
      expect(data.bccAddresses).toEqual([]);
    });

    it('deduplicates the branch when a master-addressed rule already copied it', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({
          shipParticular: {
            ...VESSEL,
            operator: {
              ...VESSEL.operator,
              emails: ['ops@molgsm.sg', 'JSE@NAVIERAMAR.COM'],
            },
          },
          branch: { ...BRANCH_FIXTURE, emails: ['jse@navieramar.com'] },
        }),
      );

      const data = await service.getComposeData(NOM_ID, 'ETA_REQUEST', 'agent@navieramar.com');

      expect(
        data.ccAddresses.filter((email) => email.toLowerCase() === 'jse@navieramar.com'),
      ).toHaveLength(1);
    });

    it('leaves the notice to the terminal on the terminal addressing', async () => {
      mockPrisma.nomination.findUnique.mockResolvedValue(
        composeNomination({ shipParticular: VESSEL }),
      );

      const data = await service.getComposeData(NOM_ID, 'ETA_TERMINAL', 'agent@navieramar.com');

      expect(data.toAddresses).toEqual([...TERMINAL_EMAILS, ...SHIPPER_EMAILS]);
      expect(data.toAddresses).not.toContain('master@hakkaisan.sat');
    });
  });

  // -------------------------------------------------------------------------
  // getComposeData — SOF figure blocks
  //
  // Bills of lading and the ship's own figures are compared side by side on the
  // statement, so the columns have to line up on the comma: barrels are stated
  // whole and tonnages to three decimals.
  // -------------------------------------------------------------------------
  describe('getComposeData — SOF figure blocks', () => {
    /** A timesheet with one cargo column of figures on both blocks. */
    const SOF_FIXTURE = {
      entries: [],
      bunkersData: null,
      draftData: null,
      shipFiguresData: {
        columns: ['Merey 16 Crude Oil'],
        rows: {
          bbls: ['1949562'],
          mtons: ['287912.375'],
          ltons: ['283445.5'],
          api: ['16.4'],
          temp: ['120.5'],
          rob: [''],
        },
      },
      blFiguresData: {
        columns: ['Merey 16 Crude Oil'],
        rows: {
          // Truncated, never rounded — .9 of a barrel was not loaded.
          grossBbls: ['755553.9'],
          netBbls: ['750000'],
          grossMt: ['114375.613'],
          netMt: ['113460'],
          grossLt: ['112569.841'],
          netLt: ['111667.5'],
          api: ['16.4'],
          temp: ['120.5'],
          client: ['Cargill S.A.'],
          consignee: ['Reliance'],
          destination: ['Sikka'],
          scacCode: ['NVMR'],
          date: ['18/07/2026'],
          blNumber: ['1'],
          remark: [''],
        },
      },
      slopDischargedData: null,
      bunkersReceivedData: null,
      lettersData: null,
      remarksData: null,
    };

    /** The rendered SOF section named by `key`, as lines. */
    async function sofSectionLines(key: string): Promise<string[]> {
      await service.getComposeData(NOM_ID, 'SOF', 'agent@navieramar.com');
      return String(lastTemplateVars()[key]).split('\n');
    }

    beforeEach(() => {
      mockPrisma.user.findUnique.mockResolvedValue(null);
      mockPrisma.pedr.findUnique.mockResolvedValue({ etaRecord: null });
      mockPrisma.nomination.findUnique.mockResolvedValue(composeNomination());
      mockPrisma.sofTimesheet.findUnique.mockResolvedValue(SOF_FIXTURE);
      mockEmailTemplateService.render.mockResolvedValue({
        subject: null,
        bodyText: 'body',
        bodyHtml: '<pre>body</pre>',
      });
    });

    it('states barrels whole and tonnages to three decimals', async () => {
      const lines = await sofSectionLines('bl_figures_section');

      expect(lines).toContainEqual(expect.stringContaining('755,553'));
      expect(lines).not.toContainEqual(expect.stringContaining('755,553.9'));
      expect(lines).toContainEqual(expect.stringContaining('113,460.000'));
      expect(lines).toContainEqual(expect.stringContaining('111,667.500'));
    });

    it('lines the commas of the BL figures up with each other', async () => {
      const lines = await sofSectionLines('bl_figures_section');
      const row = (prefix: string) => lines.find((l) => l.startsWith(prefix)) ?? '';

      const bbls = row('Bbls at 60 F');
      const mtons = row('M/Tons at 60 F');
      const ltons = row('L/Tons at 60 F');

      // Gross column: the comma of "755,553" sits above that of "114,375.613".
      expect(bbls.indexOf(',')).toBe(mtons.indexOf(','));
      expect(bbls.indexOf(',')).toBe(ltons.indexOf(','));
      // Net column, whose start the gross decimals must not have shifted.
      expect(bbls.lastIndexOf(',')).toBe(mtons.lastIndexOf(','));
      expect(bbls.lastIndexOf(',')).toBe(ltons.lastIndexOf(','));
    });

    it('heads each BL column over the figures it belongs to', async () => {
      const lines = await sofSectionLines('bl_figures_section');
      const header = lines.find((l) => l.includes('Gross')) ?? '';
      const mtons = lines.find((l) => l.startsWith('M/Tons at 60 F')) ?? '';

      // Each heading ends where its own column ends.
      const endOf = (line: string, text: string) => line.indexOf(text) + text.length;
      expect(endOf(header, 'Gross')).toBe(endOf(mtons, '114,375.613'));
      expect(endOf(header, 'Net')).toBe(endOf(mtons, '113,460.000'));
    });

    it("states the ship's API and temperature next to its loaded figures", async () => {
      const lines = await sofSectionLines('vessel_cargo_figures_section');

      expect(lines).toContainEqual(expect.stringContaining('API:'));
      expect(lines).toContainEqual(expect.stringContaining('16.4'));
      expect(lines).toContainEqual(expect.stringContaining('Temp:'));
      expect(lines).toContainEqual(expect.stringContaining('120.5'));
    });

    it("quotes the ship's figures in the units the bill states them in", async () => {
      const lines = await sofSectionLines('vessel_cargo_figures_section');
      const row = (label: string) => lines.find((l) => l.startsWith(label)) ?? '';

      // Barrels whole, tonnages to three decimals, and the commas aligned.
      const bbls = row("Ship's Loaded Figures Bbls:");
      const mtons = row("Ship's Loaded Figures M/T:");
      expect(bbls).toContain('1,949,562');
      expect(mtons).toContain('287,912.375');
      expect(row("Ship's Loaded Figures L/T:")).toContain('283,445.500');
      expect(bbls.lastIndexOf(',')).toBe(mtons.lastIndexOf(','));
    });

    it('drops a cargo column that carries no figures at all', async () => {
      mockPrisma.sofTimesheet.findUnique.mockResolvedValue({
        ...SOF_FIXTURE,
        shipFiguresData: {
          columns: ['Merey 16 Crude Oil'],
          rows: { bbls: [''], mtons: [''], ltons: [''], api: [''], temp: [''], rob: [''] },
        },
      });

      await service.getComposeData(NOM_ID, 'SOF', 'agent@navieramar.com');

      expect(lastTemplateVars()['vessel_cargo_figures_section']).toBe('');
    });

    it.each(Array.from({ length: 16 }, (_, index) => index))(
      'renders exactly the enabled support sections for mask %s',
      async (mask) => {
        const flags = [1, 2, 4, 8].map((bit) => Boolean(mask & bit));
        mockPrisma.sofTimesheet.findUnique.mockResolvedValue({
          ...SOF_FIXTURE,
          bunkersData: { IFO: { arrival: '100', sailing: '80' } },
          draftData: { FWD: { arrival: '8', sailing: '7' } },
          includeBunkersDraftParcel: flags[0],
          includeBillShipFigures: flags[1],
          includeLettersRemarks: flags[2],
          includeSlopBunkers: flags[3],
          sofParcelsData: {
            columns: ['QA Parcel'],
            rows: { qtyOfferedBblsHr: ['1200'], qtyRequestedBblsHr: ['900'], numPumps: ['3'] },
            comments: { qtyRequestedBblsHr: '2.5% variation — agreed at key meeting' },
          },
          lettersData: {
            items: [
              { from: '', to: '', comment: '' },
              { from: 'Surveyor', to: 'Master', comment: 'QA Letter' },
            ],
          },
          remarksData: {
            items: [
              {
                remark: 'QA Delay',
                beginDate: '2026-10-26',
                beginTime: '10:00',
                endDate: '2026-10-26',
                endTime: '12:00',
                comment: 'QA Reason',
              },
            ],
          },
          slopDischargedData: { rows: [{ event: 'QA Slop', date: '2026-10-26', time: '13:00' }] },
        });
        await service.getComposeData(NOM_ID, 'SOF', 'agent@navieramar.com');
        const vars = lastTemplateVars();
        expect(Boolean(vars['parcel_figures_section'])).toBe(flags[0]);
        expect(Boolean(vars['arrival_conditions_section'])).toBe(flags[0]);
        expect(Boolean(vars['sailed_conditions_section'])).toBe(flags[0]);
        expect(Boolean(vars['vessel_cargo_figures_section'])).toBe(flags[1]);
        expect(Boolean(vars['bl_figures_section'])).toBe(flags[1]);
        expect(Boolean(vars['letters_section'])).toBe(flags[2]);
        expect(Boolean(vars['remarks_section'])).toBe(flags[2]);
        expect(Boolean(vars['slop_bunkers_section'])).toBe(flags[3]);
        if (flags[0]) {
          expect(vars['parcel_figures_section']).toContain('Requested by vessel (BBLS/HR): 900');
          expect(vars['parcel_figures_section']).toContain(
            '2.5% variation — agreed at key meeting',
          );
        }
        if (flags[2]) {
          expect(vars['letters_section']).toBe('01. From: Surveyor — To: Master — QA Letter');
          expect(vars['remarks_section']).toContain(
            'Fm 2026-10-26 10:00 To 2026-10-26 12:00 QA Delay QA Reason',
          );
          expect(vars['remarks_section']).not.toContain('Pending data');
        }
      },
    );

    it('renders the real SOF template with selected figures, protest parties and entered remarks', async () => {
      const realTemplates = new EmailTemplateService();
      mockEmailTemplateService.render.mockImplementation(
        (...args: Parameters<EmailTemplateService['render']>) => realTemplates.render(...args),
      );
      mockPrisma.sofTimesheet.findUnique.mockResolvedValue({
        ...SOF_FIXTURE,
        entries: [
          {
            occurredAt: NOW,
            activity: { name: 'Safe Key Meeting Completed' },
            comment: 'QA meeting notes',
          },
        ],
        sofParcelsData: {
          columns: ['QA Cargo'],
          rows: { qtyOfferedBblsHr: ['1200'], qtyRequestedBblsHr: ['900'] },
        },
        lettersData: { items: [{ from: 'Surveyor', to: 'Master', comment: 'QA Letter' }] },
        remarksData: {
          items: [
            {
              remark: 'Awaiting',
              beginDate: '2026-10-26',
              beginTime: '10:00',
              endDate: '2026-10-26',
              endTime: '12:00',
              comment: 'QA delay notes',
            },
          ],
        },
      });
      const composed = await service.getComposeData(NOM_ID, 'SOF_INTERIM', 'agent@example.test');
      expect(composed.subject).toContain('Interim Statement of Facts');
      for (const value of [
        'Safe Key Meeting Completed',
        'Requested by vessel (BBLS/HR): 900',
        'From: Surveyor — To: Master — QA Letter',
        'Fm 2026-10-26 10:00 To 2026-10-26 12:00 Awaiting QA delay notes',
      ])
        expect(composed.bodyText).toContain(value);
      expect(composed.bodyText).not.toContain('Pending data');
    });

    it.each([
      { action: 'SOF_INTERIM', title: 'Interim Statement of Facts' },
      { action: 'SOF', title: 'Final Statement of Facts' },
    ])(
      'appends the exact $action subject title to the saved business reference',
      async ({ action, title }) => {
        const base = 'FOREVER VOY. 005-26 - Calling to PDVSA PUERTO MIRANDA SN3092/26/MBO';
        mockPrisma.nomination.findUnique.mockResolvedValue(composeNomination({ subject: base }));
        const realTemplates = new EmailTemplateService();
        mockEmailTemplateService.render.mockImplementation(
          (...args: Parameters<EmailTemplateService['render']>) => realTemplates.render(...args),
        );

        const composed = await service.getComposeData(NOM_ID, action, 'agent@example.test');

        expect(composed.subject).toBe(`${base} - ${title}`);
        expect(composed.subject?.split(title)).toHaveLength(2);
      },
    );

    it.each(['SOF', 'SOF_INTERIM'])(
      'keeps Safe Key Meeting in the saved timeline for %s',
      async (action) => {
        mockPrisma.sofTimesheet.findUnique.mockResolvedValue({
          ...SOF_FIXTURE,
          entries: [
            {
              occurredAt: NOW,
              activity: { name: 'Safe Key Meeting Completed' },
              comment: 'Recorded details',
            },
          ],
        });
        await service.getComposeData(NOM_ID, action, 'agent@navieramar.com');
        expect(lastTemplateVars()['statement_of_facts_log']).toContain(
          'Safe Key Meeting Completed Recorded details',
        );
        expect(lastTemplateVars()['sof_title']).toBe(
          action === 'SOF' ? 'Final Statement of Facts' : 'Interim Statement of Facts',
        );
      },
    );

    it('requires an explicit opt-in for calculated summaries and omits them from interim SOF', async () => {
      mockPrisma.sofTimesheet.findUnique.mockResolvedValue({
        ...SOF_FIXTURE,
        remarksData: { includeOperationalSummary: true, items: [] },
      });
      await service.getComposeData(NOM_ID, 'SOF', 'agent@navieramar.com');
      expect(lastTemplateVars()['remarks_section']).toContain('Total Time Turnaround');
      await service.getComposeData(NOM_ID, 'SOF_INTERIM', 'agent@navieramar.com');
      expect(lastTemplateVars()['remarks_section']).toBe('');
    });

    it('suppresses each optional support block when excluded from the final SOF', async () => {
      mockPrisma.sofTimesheet.findUnique.mockResolvedValue({
        ...SOF_FIXTURE,
        includeBunkersDraftParcel: false,
        includeBillShipFigures: false,
        includeLettersRemarks: false,
        includeSlopBunkers: false,
        bunkersData: { IFO: { arrival: '100', sailing: '80' } },
        draftData: { FWD: { arrival: '8', sailing: '7' } },
        lettersData: { items: [{ from: 'Master', to: 'Shore', comment: 'Protest' }] },
        remarksData: {
          items: [
            {
              remark: 'Rain',
              beginDate: '01/08/2026',
              beginTime: '10:00',
              endDate: '01/08/2026',
              endTime: '11:00',
              comment: '',
            },
          ],
        },
        slopDischargedData: {
          rows: [{ event: 'Slop', date: '01/08/2026', time: '12:00' }],
        },
      });

      await service.getComposeData(NOM_ID, 'SOF', 'agent@navieramar.com');

      expect(lastTemplateVars()).toEqual(
        expect.objectContaining({
          arrival_conditions_section: '',
          sailed_conditions_section: '',
          bl_figures_section: '',
          vessel_cargo_figures_section: '',
          letters_section: '',
          remarks_section: '',
          slop_bunkers_section: '',
        }),
      );
    });
  });

  describe('getComposeData — cargo update stops before the SOF log', () => {
    beforeEach(() => {
      mockPrisma.user.findUnique.mockResolvedValue(null);
      mockPrisma.pedr.findUnique.mockResolvedValue({ etaRecord: null });
      mockPrisma.nomination.findUnique.mockResolvedValue(composeNomination());
      mockEmailTemplateService.render.mockResolvedValue({
        subject: null,
        bodyText: 'body',
        bodyHtml: '<pre>body</pre>',
      });
    });

    it('provides a rounded Caracas subject stamp without rounding the saved event clock', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2027-01-01T03:55:00Z'));
      try {
        await service.getComposeData(NOM_ID, 'CARGO_UPDATE', 'agent@navieramar.com');
        expect(lastTemplateVars()['update_subject_stamp']).toBe('01.01.2027 00:00 Hrs');
        expect(mockPrisma.sofTimesheet.findUnique).toHaveBeenCalledWith({
          where: { nominationId: NOM_ID },
          select: { cargoEstimates: true },
        });
        expect(mockPrisma.nomination.update).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    it('does not fetch or append Statement of Facts entries', async () => {
      await service.getComposeData(NOM_ID, 'CARGO_UPDATE', 'agent@navieramar.com');

      expect(lastTemplateVars()['statement_of_facts_log']).toBe('');
      expect(mockPrisma.sofTimesheet.findUnique).toHaveBeenCalledWith({
        where: { nominationId: NOM_ID },
        select: { cargoEstimates: true },
      });
    });
  });

  // -------------------------------------------------------------------------
  // resolveClientNamesByTypes — every owner/operator on the roster
  // -------------------------------------------------------------------------
  describe('resolveClientNamesByTypes', () => {
    type Row = { type: string; name: string };
    const OPERATOR_TYPES = [
      'commercial operator',
      'technical operator',
      'disponent owner',
      'head owner',
    ];
    const resolve = (clients: Row[]): string[] =>
      (
        NominationsService as unknown as {
          resolveClientNamesByTypes: (c: Row[], t: readonly string[]) => string[];
        }
      ).resolveClientNamesByTypes(clients, OPERATOR_TYPES);

    it('returns every matching row in the order the roster lists them', () => {
      expect(
        resolve([
          { type: 'Head Owner', name: 'Mitsui O.S.K. Lines, Ltd.' },
          { type: 'Commercial Operator', name: 'MOL India Private Limited' },
        ]),
      ).toEqual(['Mitsui O.S.K. Lines, Ltd.', 'MOL India Private Limited']);
    });

    it('matches the type case-insensitively and trims the name', () => {
      expect(resolve([{ type: '  TECHNICAL OPERATOR ', name: '  MOL GSM  ' }])).toEqual([
        'MOL GSM',
      ]);
    });

    it('skips the blank rows auto-created on every nomination', () => {
      expect(
        resolve([
          { type: 'Head Owner', name: '' },
          { type: 'Disponent Owner', name: '   ' },
          { type: 'Commercial Operator', name: 'MOL India Private Limited' },
        ]),
      ).toEqual(['MOL India Private Limited']);
    });

    it('leaves the cargo and chartering side out', () => {
      expect(
        resolve([
          { type: 'Charterer', name: 'Reliance Industries Limited' },
          { type: 'Time Charter', name: 'Reliance Industries Limited' },
          { type: 'Shipper', name: 'Cargill S.A.' },
          { type: 'Receivers', name: 'Reliance Jamnagar' },
        ]),
      ).toEqual([]);
    });

    it('names a company appearing under two types once', () => {
      expect(
        resolve([
          { type: 'Head Owner', name: 'Mitsui O.S.K. Lines, Ltd.' },
          { type: 'Technical Operator', name: 'MITSUI O.S.K. LINES, LTD.' },
        ]),
      ).toEqual(['Mitsui O.S.K. Lines, Ltd.']);
    });
  });

  // -------------------------------------------------------------------------
  // resolveShipper — the shipper named on the terminal notice
  //
  // "ETA — Send to Terminal" is addressed to the shipper and the terminal, so
  // this feeds both the body's "CC:" line and the To line. Addresses come only
  // from the linked master-data record: a notice must never be mailed to a
  // company picked by matching a hand-typed name.
  // -------------------------------------------------------------------------
  describe('resolveShipper', () => {
    type Row = {
      type: string;
      name: string;
      shipper?: { name: string; emails: string[] } | null;
    };
    const resolve = (clients: Row[]): { name: string; emails: string[] } =>
      (
        NominationsService as unknown as {
          resolveShipper: (c: Row[]) => { name: string; emails: string[] };
        }
      ).resolveShipper(clients);

    it('returns the linked shipper name and addresses', () => {
      expect(
        resolve([
          { type: 'Charterer', name: 'Reliance Industries Limited' },
          {
            type: 'Shipper',
            name: 'Cargill S.A.',
            client: { name: 'Cargill S.A.', emails: ['ops@cargill.com', 'docs@cargill.com'] },
          },
        ]),
      ).toEqual({ name: 'Cargill S.A.', emails: ['ops@cargill.com', 'docs@cargill.com'] });
    });

    it('gives a hand-typed row its name but no addresses', () => {
      expect(resolve([{ type: 'Shipper', name: 'Some Trader Ltd', client: null }])).toEqual({
        name: 'Some Trader Ltd',
        emails: [],
      });
    });

    it('matches the type case-insensitively and trims the name', () => {
      expect(resolve([{ type: ' SHIPPER ', name: '  Cargill S.A. ' }])).toEqual({
        name: 'Cargill S.A.',
        emails: [],
      });
    });

    it('falls back to the linked record name when the row name is blank', () => {
      expect(
        resolve([
          {
            type: 'Shipper',
            name: '   ',
            client: { name: 'Cargill S.A.', emails: ['ops@cargill.com'] },
          },
        ]),
      ).toEqual({ name: 'Cargill S.A.', emails: ['ops@cargill.com'] });
    });

    it('skips the blank rows auto-created on every nomination', () => {
      expect(
        resolve([
          { type: 'Charterer', name: '' },
          { type: 'Shipper', name: '' },
        ]),
      ).toEqual({ name: '', emails: [] });
    });

    it('returns empty when no shipper row exists, so the CC line is dropped', () => {
      expect(resolve([{ type: 'Charterer', name: 'Reliance Industries Limited' }])).toEqual({
        name: '',
        emails: [],
      });
    });
  });
});

// ---------------------------------------------------------------------------
// dedupeEmails — the To line of a terminal notice merges two address lists, and
// the same terminal address is routinely registered in both.
// ---------------------------------------------------------------------------
describe('dedupeEmails', () => {
  it('keeps distinct addresses in the order given', () => {
    expect(dedupeEmails(['ops@terminal.com', 'docs@cargill.com'])).toEqual([
      'ops@terminal.com',
      'docs@cargill.com',
    ]);
  });

  it('drops case-only duplicates, keeping the first spelling', () => {
    expect(dedupeEmails(['Ops@Terminal.com', 'ops@terminal.com'])).toEqual(['Ops@Terminal.com']);
  });

  it('trims and drops blanks rather than emitting an empty recipient', () => {
    expect(dedupeEmails(['  ops@terminal.com  ', '', '   '])).toEqual(['ops@terminal.com']);
  });

  it('returns empty for an empty list', () => {
    expect(dedupeEmails([])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// alignFigureColumn — the agency's "the commas line up with the commas"
// ---------------------------------------------------------------------------
describe('alignFigureColumn', () => {
  /** Index of the first thousands comma in each padded cell. */
  const commas = (cells: string[]) => cells.map((c) => c.indexOf(','));

  it('puts the comma of a whole figure above that of a three-decimal one', () => {
    const out = alignFigureColumn(['755,553', '114,375.613', '112,569.841']);
    expect(commas(out)).toEqual([3, 3, 3]);
  });

  it('pads the decimals out so the column still ends flush', () => {
    const out = alignFigureColumn(['755,553', '114,375.613']);
    expect(out).toEqual(['755,553    ', '114,375.613']);
    expect(new Set(out.map((c) => c.length)).size).toBe(1);
  });

  it('shifts the shorter integers right, so both integer parts end together', () => {
    const out = alignFigureColumn(['1,949,562', '287,912.375']);
    expect(out).toEqual(['1,949,562    ', '  287,912.375']);
    // The last comma of each figure sits three digits from the end of its
    // integer part, so aligning those ends aligns the commas above them.
    expect(out.map((c) => c.trimEnd().replace(/\..*$/, '').length)).toEqual([9, 9]);
  });

  it('pads a blank cell out rather than collapsing the column', () => {
    expect(alignFigureColumn(['16.4', ''])).toEqual(['16.4', ' '.repeat(4)]);
  });

  it('returns an empty column for an empty list', () => {
    expect(alignFigureColumn([])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Notice formatters — these render onto legally binding notices, so the exact
// output matters and is pinned here.
// ---------------------------------------------------------------------------
describe('formatLaydayRange', () => {
  // Local dates: the formatter reads calendar parts, matching how the agency
  // reads laydays off the fixture.
  const d = (y: number, m: number, day: number) => new Date(y, m - 1, day);

  it('collapses month and year when both ends share them', () => {
    expect(formatLaydayRange(d(2026, 7, 6), d(2026, 7, 10))).toBe('Jul. 06th-10th, 2026');
  });

  it('repeats the month across a month boundary', () => {
    expect(formatLaydayRange(d(2026, 7, 30), d(2026, 8, 2))).toBe('Jul. 30th - Aug. 02nd, 2026');
  });

  it('repeats the year across a year boundary', () => {
    expect(formatLaydayRange(d(2025, 12, 30), d(2026, 1, 2))).toBe(
      'Dec. 30th, 2025 - Jan. 02nd, 2026',
    );
  });

  it('renders a single date when only one end is set', () => {
    expect(formatLaydayRange(d(2026, 2, 3), null)).toBe('Feb. 03rd, 2026');
    expect(formatLaydayRange(null, d(2026, 2, 7))).toBe('Feb. 07th, 2026');
  });

  it('returns empty when no laydays are recorded, so the line is dropped', () => {
    expect(formatLaydayRange(null, null)).toBe('');
  });

  it('uses "th" for the teens rather than st/nd/rd', () => {
    expect(formatLaydayRange(d(2026, 5, 11), d(2026, 5, 13))).toBe('May. 11th-13th, 2026');
    expect(formatLaydayRange(d(2026, 5, 21), d(2026, 5, 22))).toBe('May. 21st-22nd, 2026');
  });
});

describe('formatCargoQuantity', () => {
  it('groups thousands so a cargo figure is readable', () => {
    expect(formatCargoQuantity(1900000)).toBe('1,900,000');
    expect(formatCargoQuantity(2000)).toBe('2,000');
    expect(formatCargoQuantity(999)).toBe('999');
  });

  it('accepts the numeric strings that come out of the parcels JSON', () => {
    expect(formatCargoQuantity('1900000')).toBe('1,900,000');
  });

  it('renders nothing for a missing quantity rather than "0" or "NaN"', () => {
    expect(formatCargoQuantity(null)).toBe('');
    expect(formatCargoQuantity(undefined)).toBe('');
    expect(formatCargoQuantity('')).toBe('');
  });

  it('passes non-numeric text through untouched', () => {
    expect(formatCargoQuantity('part cargo')).toBe('part cargo');
  });
});

describe('formatEtcStamp', () => {
  it('renders the picked ETC as DD/MM/YYYY HH:mm', () => {
    expect(formatEtcStamp('2026-08-02', '02:00')).toBe('02/08/2026 02:00');
  });

  it('keeps 24-hour times as picked — an ETC is never AM/PM on a notice', () => {
    expect(formatEtcStamp('2026-08-02', '23:45')).toBe('02/08/2026 23:45');
  });

  it('keeps midnight on the day it was picked', () => {
    // The stamp is reordered textually, never parsed through `Date` — a UTC
    // parse of "2026-08-02T00:30" would render as the 1st on any negative
    // offset, moving a legally binding ETC by a day.
    expect(formatEtcStamp('2026-08-02', '00:30')).toBe('02/08/2026 00:30');
  });

  it('drops the time when only a date was picked', () => {
    expect(formatEtcStamp('2026-08-02', '')).toBe('02/08/2026');
    expect(formatEtcStamp('2026-08-02', null)).toBe('02/08/2026');
  });

  it('returns empty when no ETC is recorded, so the line reads as blank', () => {
    expect(formatEtcStamp(null, null)).toBe('');
    expect(formatEtcStamp(undefined, undefined)).toBe('');
    expect(formatEtcStamp('', '')).toBe('');
  });

  it('passes legacy free-typed values through untouched', () => {
    expect(formatEtcStamp('Aug 02nd, 2026 02:00', undefined)).toBe('Aug 02nd, 2026 02:00');
  });
});
