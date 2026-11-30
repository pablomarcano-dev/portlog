import { NominationsService } from './nominations.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { NominationCargoUpdateInput } from '@portlog/schemas';

describe('cargo and shared SOF estimate persistence', () => {
  const parcel = {
    product: 'Crude',
    quantity: 1000.25,
    unit: 'BBLS',
    operation: 'Load',
    qtyOnBoard: 20.5,
  };
  const input: NominationCargoUpdateInput = {
    parcels: [parcel],
    cargoEstimates: { etc: '2026-11-30T12:00', etdBerth: null, etd: null },
    estimatesVersion: 0,
    expectedUpdatedAt: '2026-11-30T12:00:00Z',
  };
  const fixture = () => {
    const tx = {
      nomination: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ parcels: [parcel], updatedAt: new Date(input.expectedUpdatedAt) }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      sofTimesheet: {
        upsert: jest.fn().mockResolvedValue({ id: 'sof' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const prisma = { $transaction: jest.fn(async (fn: (value: typeof tx) => unknown) => fn(tx)) };
    const service = new NominationsService(
      prisma as unknown as PrismaService,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return { tx, service };
  };
  it('updates estimates and figures atomically and preserves fractional data', async () => {
    const { tx, service } = fixture();
    await expect(service.updateCargo('nom', input, false)).resolves.toEqual({
      estimatesVersion: 1,
      updatedAt: new Date(input.expectedUpdatedAt),
    });
    expect(tx.nomination.updateMany).toHaveBeenCalledWith({
      where: { id: 'nom', updatedAt: new Date(input.expectedUpdatedAt) },
      data: { parcels: [parcel] },
    });
    expect(tx.sofTimesheet.updateMany).toHaveBeenCalledWith({
      where: { id: 'sof', estimatesVersion: 0 },
      data: { cargoEstimates: input.cargoEstimates, estimatesVersion: { increment: 1 } },
    });
  });
  it('rejects stale writes before altering cargo data', async () => {
    const { tx, service } = fixture();
    tx.sofTimesheet.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.updateCargo('nom', input)).rejects.toThrow('Estimates changed');
    expect(tx.nomination.updateMany).not.toHaveBeenCalled();
  });
  it('allows agents to select cargoes and edit operational figures but protects nomination data', async () => {
    const { service } = fixture();
    await expect(
      service.updateCargo(
        'nom',
        { ...input, parcels: [{ ...parcel, includeInCargoUpdate: false, qtyOnBoard: 21.5 }] },
        false,
      ),
    ).resolves.toBeDefined();
    await expect(
      service.updateCargo('nom', { ...input, parcels: [{ ...parcel, quantity: 2000 }] }, false),
    ).rejects.toThrow('Agents cannot change');
    await expect(service.updateCargo('nom', { ...input, parcels: [] }, false)).rejects.toThrow(
      'Agents cannot change',
    );
  });
});
