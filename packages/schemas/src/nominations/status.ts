import { NominationStatus } from './enums.js';

// ---------------------------------------------------------------------------
// Derived nomination status — single source of truth for the lifecycle.
//
// Status is not a manual state machine; it reflects reality computed from a few
// facts every time a nomination is read:
//   - NOMINATED : the default, once the nomination is created
//   - IN_PORT   : the prearrival message was sent AND we are past layDaysFirst
//   - FULL_AWAY : the final SOF was sent AND we are past layDaysLast
//   - CANCELLED : a manual override (persisted) that wins over everything above
//
// Null laydays dates mean the corresponding window has not been reached, so the
// nomination cannot advance past NOMINATED / IN_PORT on that account.
// ---------------------------------------------------------------------------
export interface SofStatusEvent {
  occurredAt: Date | string;
  order?: number;
  activity?: { name: string } | null;
  activityName?: string | null;
}
const EVENT_STATUS: Record<string, NominationStatus> = {
  'end of sea passage': 'IN_PORT',
  anchored: 'IN_PORT',
  'anchored aw. berth availability': 'IN_PORT',
  'anchored awaiting berth': 'IN_PORT',
  'all fast': 'BERTHED',
  'sailed full away': 'FULL_AWAY',
  'sailed full ahead': 'FULL_AWAY',
};
export function deriveSofStatus(events: readonly SofStatusEvent[], now: Date): NominationStatus {
  const ordered = events
    .map((event, index) => ({ event, index, at: new Date(event.occurredAt).getTime() }))
    .filter(({ at }) => Number.isFinite(at) && at <= now.getTime())
    .sort(
      (a, b) =>
        a.at - b.at || (a.event.order ?? a.index) - (b.event.order ?? b.index) || a.index - b.index,
    );
  let status: NominationStatus = 'NOMINATED';
  for (const { event } of ordered) {
    const name = (event.activity?.name ?? event.activityName ?? '')
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase();
    const next =
      EVENT_STATUS[name] ??
      (/^anchored(?: |$)/.test(name)
        ? 'IN_PORT'
        : /^all fast at(?: |$)/.test(name)
          ? 'BERTHED'
          : undefined);
    if (next) status = next;
  }
  return status;
}

export interface NominationStatusFacts {
  /** Persisted cancellation flag — wins over all derived values. */
  cancelled: boolean;
  /** Present timesheet wins over legacy email/date inference, including an emptied timesheet. */
  sofEntries?: readonly SofStatusEvent[];
  /** A PREARRIVAL email dispatch has been sent for this nomination. */
  prearrivalSent: boolean;
  /** A final SOF email dispatch has been sent for this nomination. */
  sofSent: boolean;
  layDaysFirst: Date | null;
  layDaysLast: Date | null;
  /** Reference "now" for the date comparisons. */
  now: Date;
}

export function deriveNominationStatus(f: NominationStatusFacts): NominationStatus {
  if (f.cancelled) return 'CANCELLED';
  if (f.sofEntries !== undefined) return deriveSofStatus(f.sofEntries, f.now);
  if (f.sofSent && f.layDaysLast != null && f.now > f.layDaysLast) return 'FULL_AWAY';
  if (f.prearrivalSent && f.layDaysFirst != null && f.now > f.layDaysFirst) return 'IN_PORT';
  return 'NOMINATED';
}
