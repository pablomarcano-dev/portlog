export interface DirectoryRecord {
  id: string;
  label: string;
  description?: string;
}

/** Keep the visible order stable while remote matches arrive, including records not yet paged in. */
export function directoryRecords(
  loaded: DirectoryRecord[],
  query: string,
  remote: DirectoryRecord[] = [],
  restrictToList = false,
): DirectoryRecord[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return loaded;

  const records = new Map<string, DirectoryRecord>();
  const remoteIds = new Set(remote.map((item) => item.id));
  for (const item of loaded) {
    if (
      item.label.toLowerCase().includes(needle) ||
      item.description?.toLowerCase().includes(needle) ||
      remoteIds.has(item.id)
    ) {
      records.set(item.id, item);
    }
  }
  if (!restrictToList) {
    for (const item of remote) {
      if (!records.has(item.id)) records.set(item.id, item);
    }
  }
  return [...records.values()];
}
