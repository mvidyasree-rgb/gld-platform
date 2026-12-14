// NotificationService v1: in-app notifications, plus delivery through channel adapters
// (email, Slack, Teams) when they are connected. Unconnected channels are skipped and
// reported as such; nothing is claimed as sent that was not.

import { randomUUID } from "node:crypto";
import { GldError, requireUser, type Ctx, type ServiceContract } from "../core.js";
import type { GldDatabase, Repo } from "../db.js";
import type { Notification } from "../model.js";
import { z } from "zod";

export const NOTIFICATION_VERSION = "notifications@1.0.0";
export const NOTIFICATION_CONTRACT: ServiceContract = {
  name: "NotificationService",
  version: NOTIFICATION_VERSION,
  description: "In-app notifications for matter, payment and ticket events; email/Slack/Teams delivery through adapters when connected.",
  operations: { notify: { input: z.object({ user_id: z.string(), kind: z.string(), title: z.string() }) as never, output: "Notification" } },
};

export interface ChannelAdapter {
  id: string;
  label: string;
  connected(): boolean;
  send(n: Notification): Promise<void>;
}

export class NotificationService {
  readonly contract = NOTIFICATION_CONTRACT;
  readonly rows: Repo<Notification & { deliveries: { channel: string; status: "delivered" | "not_connected" | "failed" }[] }>;
  constructor(
    db: GldDatabase,
    private readonly channels: ChannelAdapter[],
    private readonly now: () => Date,
  ) {
    this.rows = db.table("notifications", (n) => ({ owner_id: n.user_id, org_id: n.org_id, status: n.read ? "read" : "unread" }));
  }

  async notify(n: Omit<Notification, "id" | "read" | "created_at">): Promise<Notification> {
    const row: Notification = { ...n, id: randomUUID(), read: false, created_at: this.now().toISOString() };
    const deliveries: { channel: string; status: "delivered" | "not_connected" | "failed" }[] = [{ channel: "in_app", status: "delivered" }];
    for (const c of this.channels) {
      if (!c.connected()) {
        deliveries.push({ channel: c.id, status: "not_connected" });
        continue;
      }
      try {
        await c.send(row);
        deliveries.push({ channel: c.id, status: "delivered" });
      } catch {
        deliveries.push({ channel: c.id, status: "failed" });
      }
    }
    this.rows.put({ ...row, deliveries });
    return row;
  }

  list(ctx: Ctx, limit = 50) {
    const u = requireUser(ctx);
    return this.rows.list({ owner_id: u.id }).reverse().slice(0, limit);
  }

  markRead(ctx: Ctx, id: string | "all"): void {
    const u = requireUser(ctx);
    const rows = id === "all" ? this.rows.list({ owner_id: u.id }) : [this.rows.get(id)].filter((r) => r !== undefined);
    for (const r of rows) {
      if (r.user_id !== u.id) throw new GldError("not_found", "Notification not found.");
      if (!r.read) this.rows.put({ ...r, read: true });
    }
  }
}
