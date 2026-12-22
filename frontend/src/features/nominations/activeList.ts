import type { NominationListResponse, NominationListSearch } from '@portlog/schemas';

type Query = Partial<NominationListSearch>;
type List = (query: Query) => Promise<NominationListResponse>;

// The beta shares an older API without scope=active. Merge the three disjoint
// status streams in the same descending creation order as the server.
export async function activeList(query: Query, list: List): Promise<NominationListResponse> {
  const { page = 1, pageSize = 25 } = query;
  const limit = 100;
  const streams = await Promise.all(
    (['NOMINATED', 'IN_PORT', 'BERTHED'] as const).map(async (status) => {
      const fetchPage = (index: number) =>
        list({ ...query, scope: undefined, status, page: index, pageSize: limit });
      const first = await fetchPage(1);
      return { fetchPage, items: first.items, total: first.total, index: 0, page: 1 };
    }),
  );
  const total = streams.reduce((sum, s) => sum + s.total, 0);
  const start = (page - 1) * pageSize;
  const items: NominationListResponse['items'] = [];
  if (start < total) {
    for (let i = 0; i < Math.min(total, start + pageSize); i++) {
      let newest: (typeof streams)[number] | undefined;
      for (const s of streams) {
        if (s.index === s.items.length && s.page * limit < s.total) {
          const next = await s.fetchPage(++s.page);
          s.items = next.items;
          s.index = 0;
        }
        const row = s.items[s.index];
        if (row && (!newest || row.createdAt > newest.items[newest.index]!.createdAt)) newest = s;
      }
      if (!newest) break;
      const row = newest.items[newest.index++]!;
      if (i >= start) items.push(row);
    }
  }
  return { items, total, page, pageSize };
}
