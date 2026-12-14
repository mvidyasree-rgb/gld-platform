// Ticket status rules: which transitions exist and who may make them.
//
//   open ──start──▶ in_progress ──request info──▶ awaiting_client
//    │                 │   ▲                          │
//    │                 │   └──── client reply/resume ─┘
//    │                 └──resolve (with opinion)──▶ resolved
//    └──cancel──▶ cancelled
//
// resolved and cancelled are final.

import type { Actor, TicketStatus } from "./schemas.js";

export const TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  open: ["in_progress", "cancelled"],
  in_progress: ["awaiting_client", "resolved"],
  awaiting_client: ["in_progress"],
  resolved: [],
  cancelled: [],
};

/** Roles allowed to move a ticket into each status. */
export const TRANSITION_ROLES: Record<TicketStatus, readonly Actor["role"][]> = {
  open: [],
  in_progress: ["attorney", "client", "system"],
  awaiting_client: ["attorney"],
  resolved: ["attorney"],
  cancelled: ["client", "system"],
};

export const FINAL_STATUSES: readonly TicketStatus[] = ["resolved", "cancelled"];

export function canTransition(from: TicketStatus, to: TicketStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export const isFinal = (status: TicketStatus) => FINAL_STATUSES.includes(status);
