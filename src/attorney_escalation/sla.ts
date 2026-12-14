// SLA timer. The clock starts when the ticket is created and pauses while the
// ticket waits on the client; each pause pushes the due time back by its length.

import type { SlaTimer } from "./schemas.js";

const MINUTE = 60_000;

export function startSla(targetHours: number, now: Date): SlaTimer {
  return {
    target_hours: targetHours,
    started_at: now.toISOString(),
    due_at: new Date(now.getTime() + targetHours * 3_600_000).toISOString(),
    paused_since: null,
    paused_minutes_total: 0,
    first_response_at: null,
    met: null,
  };
}

export function pauseSla(sla: SlaTimer, now: Date): SlaTimer {
  return sla.paused_since ? sla : { ...sla, paused_since: now.toISOString() };
}

export function resumeSla(sla: SlaTimer, now: Date): SlaTimer {
  if (!sla.paused_since) return sla;
  const pausedMs = Math.max(0, now.getTime() - Date.parse(sla.paused_since));
  return {
    ...sla,
    paused_since: null,
    paused_minutes_total: sla.paused_minutes_total + Math.round(pausedMs / MINUTE),
    due_at: new Date(Date.parse(sla.due_at) + pausedMs).toISOString(),
  };
}

export function completeSla(sla: SlaTimer, now: Date): SlaTimer {
  const running = resumeSla(sla, now);
  return { ...running, met: now.getTime() <= Date.parse(running.due_at) };
}

export interface SlaStatus {
  due_at: string;
  paused: boolean;
  /** Negative when overdue. Frozen while paused. */
  minutes_remaining: number;
  breached: boolean;
  met: boolean | null;
}

export function slaStatus(sla: SlaTimer, now: Date): SlaStatus {
  const reference = sla.paused_since ? Date.parse(sla.paused_since) : now.getTime();
  const minutes_remaining = Math.round((Date.parse(sla.due_at) - reference) / MINUTE);
  return {
    due_at: sla.due_at,
    paused: sla.paused_since !== null,
    minutes_remaining,
    breached: sla.met === null ? minutes_remaining < 0 : !sla.met,
    met: sla.met,
  };
}
