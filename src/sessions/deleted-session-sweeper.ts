import type { SessionStore } from "./session-store.ts";
import type { Tenant } from "../tenants/context.ts";
import { createSweeper, type Sweeper } from "../util/sweeper.ts";

export const PURGE_AFTER_MS = 30 * 24 * 3600 * 1000;
const SWEEP_INTERVAL_MS = 24 * 3600 * 1000;

export async function sweepDeletedSessions(tenant: Tenant, sessions: SessionStore, now: number): Promise<number> {
  const expired = await sessions.listDeletedBefore(tenant, now - PURGE_AFTER_MS);
  return (await sessions.deleteSessions(expired)).deleted;
}

export function deletedSessionSweeper(tenant: Tenant, sessions: SessionStore): Sweeper {
  return createSweeper(() => sweepDeletedSessions(tenant, sessions, Date.now()), SWEEP_INTERVAL_MS, {
    label: "deleted-session-sweeper",
    immediate: true,
  });
}
