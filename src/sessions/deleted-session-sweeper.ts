import type { SessionStore } from "./session-store.ts";
import type { Tenant } from "../tenants/context.ts";
import { createSweeper, type Sweeper } from "../util/sweeper.ts";
import { reportFailure } from "../util/errors.ts";

export const PURGE_AFTER_MS = 30 * 24 * 3600 * 1000;
const SWEEP_INTERVAL_MS = 24 * 3600 * 1000;

export async function sweepDeletedSessions(tenant: Tenant, sessions: SessionStore, now: number): Promise<number> {
  let purged = 0;
  for (const id of await sessions.listDeletedBefore(tenant, now - PURGE_AFTER_MS)) {
    try {
      const { outcome } = await sessions.deleteSessions([id]);
      if (outcome === "deleted") purged++;
      else if (outcome === "in_flight")
        console.warn(`[deleted-session-sweeper] ${id} still has a run; retrying next sweep`);
    } catch (e) {
      reportFailure(`deleted-session-sweeper: purge ${id}`, e);
    }
  }
  return purged;
}

export function deletedSessionSweeper(tenant: Tenant, sessions: SessionStore): Sweeper {
  return createSweeper(() => sweepDeletedSessions(tenant, sessions, Date.now()), SWEEP_INTERVAL_MS, {
    label: "deleted-session-sweeper",
    immediate: true,
  });
}
