import { describe, expect, it } from 'vitest';
import type { NominationListItem } from '@portlog/schemas';
import { activeList } from '../activeList';

describe('active nominations on the shared API', () => {
  it('merges status pages across the API limit, preserving search and excluding inactive rows', async () => {
    const calls: string[] = [];
    const result = await activeList(
      { page: 5, pageSize: 25, scope: 'active', search: 'port' },
      async (q) => {
        expect(q.scope).toBeUndefined();
        expect(q.search).toBe('port');
        calls.push(q.status + '-' + q.page);
        const times =
          q.status === 'NOMINATED'
            ? Array.from({ length: 112 }, (_, i) => 120 - i)
            : q.status === 'BERTHED'
              ? [121, 3]
              : [122, 5];
        return {
          total: times.length,
          page: q.page!,
          pageSize: q.pageSize!,
          items: times
            .slice((q.page! - 1) * 100, q.page! * 100)
            .map((t) => ({ createdAt: new Date(t) }) as NominationListItem),
        };
      },
    );
    expect(result.total).toBe(116);
    expect(result.items.map((row) => row.createdAt.getTime())).toEqual([
      ...Array.from({ length: 14 }, (_, i) => 22 - i),
      5,
      3,
    ]);
    expect(calls).toEqual(['NOMINATED-1', 'IN_PORT-1', 'BERTHED-1', 'NOMINATED-2']);
  });
});
