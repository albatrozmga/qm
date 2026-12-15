import "./support/auto-fake-sprites.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApp } from "./support/build-app.ts";
import type { TurnRequest } from "../src/types.ts";
import { testConfig } from "./support/test-config.ts";
import { ambientTenant } from "../src/tenants/context.ts";
import { randomUUID } from "node:crypto";

const THREAD_del1 = `web:alice:${randomUUID()}`;
const THREAD_del2 = `web:alice:${randomUUID()}`;
const THREAD_del3 = `web:alice:${randomUUID()}`;
const THREAD_del4 = `web:alice:${randomUUID()}`;

function freshApp() {
  const dataDir = mkdtempSync(join(tmpdir(), "ap-session-delete-"));
  return buildApp(testConfig({ dataDir }));
}
function dm(text: string, thread: string, externalId: string): TurnRequest {
  return { surface: "test", actor: { externalId }, conversation: { kind: "dm", threadRef: thread }, text };
}

test("o dono soft-deleta o próprio chat pessoal e ele some de toda visão", async () => {
  const { app } = freshApp();
  const outcome = await app.turn(dm("apaga depois melão", THREAD_del1, "alice"));
  const sessionId = outcome.sessionId!;

  assert.equal(await app.deleteSessionForViewer(ambientTenant(), sessionId, "alice"), "ok");
  assert.equal(await app.getSessionForViewer(sessionId, { actorId: "alice" }), null, "some até para o dono");
  assert.ok(!(await app.listSessions({ actorId: "alice" })).some((s) => s.id === sessionId), "fora da lista");
  assert.equal(
    await app.deleteSessionForViewer(ambientTenant(), sessionId, "alice"),
    "not_found",
    "repetido: já invisível",
  );
  assert.ok(
    !(await app.searchSessions({ actorId: "alice" }, "melão")).some((h) => h.sessionId === sessionId),
    "não aparece mais na busca",
  );
});

test("sessão de DM do Slack é recusada (threadRef não é web:, evita destravar a conversa no Slack)", async () => {
  const { app } = freshApp();
  const outcome = await app.turn(dm("dm do slack", "dm:D12345", "alice"));
  assert.equal(await app.deleteSessionForViewer(ambientTenant(), outcome.sessionId!, "alice"), "forbidden");
});

test("não-participante não deleta (e não descobre que existe)", async () => {
  const { app } = freshApp();
  const outcome = await app.turn(dm("privado", THREAD_del2, "alice"));
  assert.equal(await app.deleteSessionForViewer(ambientTenant(), outcome.sessionId!, "carol"), "not_found");
  assert.ok(
    (await app.listSessions({ actorId: "alice" })).some((s) => s.id === outcome.sessionId),
    "segue viva para o dono",
  );
});

test("sessão de canal/grupo não é encontrada para apagar", async () => {
  const { app } = freshApp();
  const outcome = await app.turn({
    surface: "test",
    actor: { externalId: "alice" },
    conversation: { kind: "channel", threadRef: "ch:C1:t1", channelRef: "C1", audience: [{ externalId: "alice" }] },
    text: "num canal",
  });
  assert.equal(await app.deleteSessionForViewer(ambientTenant(), outcome.sessionId!, "alice"), "not_found");
});

test("o inbox, a caixa de entregas e os chats de edição de app não podem ser apagados", async () => {
  const { app } = freshApp();
  const inbox = await app.turn(dm("pelo inbox", "web:alice:inbox", "alice"));
  const appEdit = await app.turn(dm("editando o app", "web:alice:app-edit:painel", "alice"));
  const direct = await app.turn(dm("entregas", "web:alice:direct", "alice"));

  assert.equal(await app.deleteSessionForViewer(ambientTenant(), inbox.sessionId!, "alice"), "forbidden");
  assert.equal(await app.deleteSessionForViewer(ambientTenant(), appEdit.sessionId!, "alice"), "forbidden");
  assert.equal(await app.deleteSessionForViewer(ambientTenant(), direct.sessionId!, "alice"), "forbidden");
  const listed = (await app.listSessions({ actorId: "alice" })).map((s) => s.id);
  assert.ok(listed.includes(inbox.sessionId!) && listed.includes(appEdit.sessionId!));
});

test("uma mensagem nova num chat apagado é recusada em vez de rodar escondida", async () => {
  const { app } = freshApp();
  const first = await app.turn(dm("conversa que vai sumir", THREAD_del3, "alice"));
  assert.equal(await app.deleteSessionForViewer(ambientTenant(), first.sessionId!, "alice"), "ok");

  const again = await app.turn(dm("aba antiga mandando de novo", THREAD_del3, "alice"));

  assert.equal(again.status, "refused");
  assert.ok(!(await app.listSessions({ actorId: "alice" })).some((s) => s.id === first.sessionId));
});

test("apagar um chat retira as respostas que ainda estavam na fila", async () => {
  const { app, runs } = freshApp();
  const first = await app.turn(dm("primeira", THREAD_del4, "alice"));
  const queued = await app.turn({ ...dm("segunda, na fila", THREAD_del4, "alice"), async: true });
  assert.ok(queued.runId);

  assert.equal(await app.deleteSessionForViewer(ambientTenant(), first.sessionId!, "alice"), "ok");

  assert.notEqual((await runs.get(queued.runId!))?.status, "pending");
});
