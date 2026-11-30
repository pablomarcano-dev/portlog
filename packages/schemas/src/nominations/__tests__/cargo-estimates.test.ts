import {
  CargoEstimatesSchema,
  formatCargoEstimates,
  formatCargoUpdateFigure,
  NominationCargoUpdateInputSchema,
} from '../cargo-estimates';

describe('shared port-local estimates', () => {
  it.each([
    [1, '01st'],
    [2, '02nd'],
    [3, '03rd'],
    [11, '11th'],
    [12, '12th'],
    [13, '13th'],
    [21, '21st'],
    [31, '31st'],
  ])('formats day %s with its proper ordinal', (day, ordinal) => {
    const estimates = CargoEstimatesSchema.parse({
      etc: `2026-12-${String(day).padStart(2, '0')}T23:59`,
    });
    expect(formatCargoEstimates(estimates)).toBe(
      `Dec-${ordinal}, 2026 23:59 ETC (Subject to Change Due To Operational Rate / Stoppages)`,
    );
  });
  it('keeps three distinct lines and port wall-clock times across year rollover', () => {
    const lines = formatCargoEstimates({
      etc: '2026-12-31T23:59',
      etdBerth: '2027-01-01T00:10',
      etd: '2027-01-01T01:00',
    }).split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe(
      'Jan-01st, 2027 00:10 ETD From Berth (Subject to Change Due To Port Movements / Weather Conditions)',
    );
    expect(lines[2]).toBe('Jan-01st, 2027 01:00 ETD (Subject to Change)');
  });
  it('supports explicit clears and rejects invalid calendar/time values', () => {
    expect(formatCargoEstimates(CargoEstimatesSchema.parse({}))).toBe('');
    for (const etc of ['2026-02-30T12:00', '2026-01-01T24:00', '2026-01-01T12:00Z'])
      expect(CargoEstimatesSchema.safeParse({ etc }).success).toBe(false);
    expect(
      NominationCargoUpdateInputSchema.safeParse({
        parcels: [],
        cargoEstimates: {},
        estimatesVersion: -1,
      }).success,
    ).toBe(false);
  });
  it('rounds for display without modifying source precision', () => {
    const source = { quantity: 1234.51 };
    expect(formatCargoUpdateFigure(source.quantity)).toBe('1,235');
    expect(formatCargoUpdateFigure(1234.49)).toBe('1,234');
    expect(formatCargoUpdateFigure(0)).toBe('0');
    expect(source.quantity).toBe(1234.51);
  });
  it('rejects negative cargo data before any write', () => {
    expect(
      NominationCargoUpdateInputSchema.safeParse({
        parcels: [{ product: 'Crude', quantity: 1, unit: 'BBLS', qtyOnBoard: -1 }],
        cargoEstimates: {},
        estimatesVersion: 0,
        expectedUpdatedAt: '2026-11-30T12:00:00Z',
      }).success,
    ).toBe(false);
  });
});
