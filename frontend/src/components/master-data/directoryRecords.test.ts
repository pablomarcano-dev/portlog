import { describe, expect, it } from 'vitest';
import { directoryRecords } from './directoryRecords';

const a = { id: 'a', label: 'La Guaira' };
const b = { id: 'b', label: 'Guanta' };
const c = { id: 'c', label: 'Maracaibo' };

describe('Master Data search', () => {
  it('filters immediately and restores the directory when search is cleared', () => {
    expect(directoryRecords([a, b, c], ' GUA ')).toEqual([a, b]);
    expect(directoryRecords([a, b], ' ', [c])).toEqual([a, b]);
  });

  it('still finds a client by its entity type after moving that text to the second line', () => {
    const client = { id: 'client', label: 'Shipping S.A.', description: 'CHARTERER' };
    expect(directoryRecords([client], 'charterer')).toEqual([client]);
  });

  it('unifies server-only matches and loaded records without duplicate rows', () => {
    expect(directoryRecords([a, b], 'la', [c, { ...a, label: 'LGR' }, c])).toEqual([a, c]);
  });

  it('preserves the active directory filter even when the server finds more records', () => {
    expect(directoryRecords([a, b], 'LGR', [a, c], true)).toEqual([a]);
  });
});
