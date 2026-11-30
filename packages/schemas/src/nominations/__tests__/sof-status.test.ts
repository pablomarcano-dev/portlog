import { deriveNominationStatus, deriveSofStatus } from '../status';
const now = new Date('2026-11-30T12:00:00Z');
const event = (activityName: string, hour: number, order = 0) => ({
  activityName,
  occurredAt: `2026-11-30T${String(hour).padStart(2, '0')}:00:00Z`,
  order,
});
describe('SOF-derived lifecycle', () => {
  it('follows arrival, berth, reanchorage and either exact sailing name chronologically', () => {
    const entries = [event('End of Sea Passage', 1), event('All Fast', 2), event('Anchored', 3)];
    expect(deriveSofStatus(entries.slice(0, 1), now)).toBe('IN_PORT');
    expect(deriveSofStatus(entries.slice(0, 2), now)).toBe('BERTHED');
    expect(deriveSofStatus(entries, now)).toBe('IN_PORT');
    for (const label of ['Sailed Full Away', 'Sailed Full Ahead'])
      expect(deriveSofStatus([...entries, event(label, 4)], now)).toBe('FULL_AWAY');
  });
  it('ignores generic departures, future events and unknown text', () => {
    expect(
      deriveSofStatus(
        [
          event('All Fast', 2),
          event('Pilot disembarked', 3),
          event('Departure', 4),
          event('Sailed Full Away', 13),
        ],
        now,
      ),
    ).toBe('BERTHED');
  });
  it('recomputes from edited/deleted entries without altering them', () => {
    const entries = [event('All Fast', 4), event('Anchored', 1)];
    const before = JSON.stringify(entries);
    expect(deriveSofStatus(entries, now)).toBe('BERTHED');
    expect(deriveSofStatus(entries.slice(1), now)).toBe('IN_PORT');
    expect(deriveSofStatus([], now)).toBe('NOMINATED');
    expect(JSON.stringify(entries)).toBe(before);
  });
  it('keeps cancellation terminal and gives an existing timesheet precedence over sent-email inference', () => {
    const facts = {
      cancelled: false,
      prearrivalSent: true,
      sofSent: true,
      layDaysFirst: new Date(0),
      layDaysLast: new Date(0),
      now,
      sofEntries: [event('All Fast', 1)],
    };
    expect(deriveNominationStatus(facts)).toBe('BERTHED');
    expect(deriveNominationStatus({ ...facts, cancelled: true })).toBe('CANCELLED');
    expect(deriveNominationStatus({ ...facts, sofEntries: [] })).toBe('NOMINATED');
  });
});
