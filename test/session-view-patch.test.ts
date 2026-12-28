import "./support/auto-fake-sprites.ts";

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createInsecureTestServer } from "../src/api/server.ts";
import { type Core } from "../src/wiring.ts";
import { buildApp, testCore } from "./support/build-app.ts";
import type { Session } from "../src/types.ts";
import { testConfig } from "./support/test-config.ts";
import { browserImpersonationCookie, browserSessionCookie, browserSessionDeps } from "./support/browser-session.ts";
import { testTenant } from "./support/test-tenant.ts";

function start(): { base: string; built: Core; close: () => Promise<void> } {
  const built = buildApp(testConfig({ dataDir: mkdtempSync(join(tmpdir(), "session-view-patch-")) }));
  const server = createInsecureTestServer(built.app, { ...testCore(built), ...browserSessionDeps });
  server.listen(0);
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  return { base, built, close: () => new Promise<void>((r) => server.close(() => r())) };
}

async function newSession(base: string, threadRef: string): Promise<string> {
  const r = await fetch(`${base}/v1/turns`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      surface: "test",
      actor: { externalId: "U1" },
      conversation: { kind: "dm", threadRef },
      text: "hello",
    }),
  });
  const body = (await r.json()) as { status: string; sessionId?: string };
  assert.equal(body.status, "ok");
  return body.sessionId!;
}

async function patch(
  base: string,
  id: string,
  body: Record<string, unknown>,
): Promise<{ status: number; session?: Session; message?: string }> {
  const r = await fetch(`${base}/v1/sessions/${encodeURIComponent(id)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const parsed = (await r.json()) as { session?: Session; message?: string };
  return { status: r.status, ...parsed };
}

test("POST /v1/sessions/:id pins and colors the viewer's row; null clears; casing normalizes", async () => {
  const srv = start();
  try {
    const id = await newSession(srv.base, "web:U1:pin-color");

    const pinned = await patch(srv.base, id, { principalId: "U1", pinned: true, color: "#AaBbCc" });
    assert.equal(pinned.status, 200);
    assert.equal(pinned.session?.pinned, true);
    assert.equal(pinned.session?.color, "#aabbcc", "color is normalized to lowercase");

    const cleared = await patch(srv.base, id, { principalId: "U1", pinned: false, color: null });
    assert.equal(cleared.status, 200);
    assert.ok(!cleared.session?.pinned);
    assert.equal(cleared.session?.color ?? null, null, "null clears the color");
  } finally {
    await srv.close();
  }
});

test("POST /v1/sessions/:id rejects malformed colors and non-boolean pins", async () => {
  const srv = start();
  try {
    const id = await newSession(srv.base, "web:U1:pin-color-bad");

    for (const color of ["red", "#fff", "#12345", "#gggggg", "url(x)", "#aabbcc;background:red", 42]) {
      const r = await patch(srv.base, id, { principalId: "U1", color });
      assert.equal(r.status, 400, `rejects ${JSON.stringify(color)}`);
    }
    const badPin = await patch(srv.base, id, { principalId: "U1", pinned: "yes" });
    assert.equal(badPin.status, 400);

    const empty = await patch(srv.base, id, { principalId: "U1" });
    assert.equal(empty.status, 400, "an empty patch is a bad request");

    const stranger = await patch(srv.base, id, { principalId: "intruder", pinned: true });
    assert.equal(stranger.status, 404, "a non-participant cannot touch the view");
  } finally {
    await srv.close();
  }
});

test("surface session route marks a conversation unread and read", async () => {
  const srv = start();
  try {
    const id = await newSession(srv.base, "web:U1:unread");
    const unread = await patch(srv.base, id, { principalId: "U1", unread: true });
    assert.equal(unread.status, 200);
    assert.equal(unread.session?.unread, true);
    const read = await patch(srv.base, id, { principalId: "U1", unread: false });
    assert.equal(read.status, 200);
    assert.equal(read.session?.unread ?? false, false);
    assert.equal((await patch(srv.base, id, { principalId: "U1", unread: "yes" })).status, 400);
  } finally {
    await srv.close();
  }
});

test("DELETE /v1/sessions/:id permanently deletes the viewer's own chat, also for an impersonating admin", async () => {
  const srv = start();
  const remove = (id: string, principalId?: string) =>
    fetch(`${srv.base}/v1/sessions/${id}`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ principalId }),
    });
  try {
    const id = await newSession(srv.base, "web:U1:delete-me");
    assert.equal((await remove(id)).status, 400);
    assert.equal((await remove(id, "intruder")).status, 404);
    assert.ok(await srv.built.sessions.get(id));

    const deleted = await remove(id, "U1");
    assert.equal(deleted.status, 200);
    assert.deepEqual(await deleted.json(), { deleted: true });
    assert.equal((await srv.built.sessions.get(id)) ?? null, null);
    assert.equal((await remove(id, "U1")).status, 404);

    const other = await newSession(srv.base, "web:U1:delete-as-admin");
    const cookie = `${browserSessionCookie("admin-alice")}; ${browserImpersonationCookie("admin-alice", "U1")}`;
    const headers = { cookie, origin: browserSessionDeps.portalUrl };
    assert.equal((await fetch(`${srv.base}/api/sessions/${other}`, { method: "DELETE", headers })).status, 200);
    const event = (await srv.built.auditLog.events(testTenant)).find((e) => e.resource === other);
    assert.deepEqual([event?.action, event?.impersonatedBy], ["session.delete", "admin-alice"]);
  } finally {
    await srv.close();
  }
});
