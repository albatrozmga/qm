import { testDatabaseUrl } from "./support/test-database.ts";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { createPostgresSessionStore } from "../src/sessions/postgres-session-store.ts";
import { scopeId } from "../src/types.ts";
import { ambientTenant } from "../src/tenants/context.ts";

test("markSessionDeleted esconde a sessão de listByParticipant e listDeletedBefore respeita o corte", async () => {
  const store = createPostgresSessionStore(testDatabaseUrl());
  const scope = scopeId("personal", "alice");
  const s = await store.getOrCreateByThread("web:alice:t1", "dm", scope);
  await store.addParticipant(s.id, "alice");

  assert.equal((await store.listByParticipant("alice")).length, 1);

  await store.markSessionsDeleted(ambientTenant(), [s.id], 1_000);
  assert.equal((await store.listByParticipant("alice")).length, 0, "deletada some da listagem");

  assert.deepEqual(await store.listDeletedBefore(ambientTenant(), 500), [], "antes do corte: nada");
  assert.deepEqual(await store.listDeletedBefore(ambientTenant(), 2_000), [s.id], "após o corte: aparece para purga");
});

const databaseUrl = process.env.DATABASE_URL;
const backends = [
  { name: "test database", skip: false, make: () => createPostgresSessionStore(testDatabaseUrl()) },
  {
    name: "postgres",
    skip: databaseUrl ? false : "set DATABASE_URL to run the Postgres variant",
    make: () => createPostgresSessionStore(databaseUrl!),
  },
] as const;

for (const backend of backends) {
  test(`${backend.name}: apagar um chat apaga junto os subagentes que ele criou`, { skip: backend.skip }, async () => {
    const store = backend.make();
    const owner = `alice-${randomUUID()}`;
    const scope = scopeId("personal", owner);
    const root = await store.getOrCreateByThread(`web:${owner}:root`, "dm", scope);
    const child = await store.getOrCreateByThread(`sub:${owner}:child`, "dm", scope);
    const grandchild = await store.getOrCreateByThread(`sub:${owner}:grandchild`, "dm", scope);
    await store.setParentSession(child.id, root.id);
    await store.setParentSession(grandchild.id, child.id);
    for (const s of [root, child, grandchild]) await store.addParticipant(s.id, owner);

    const tree = [...(await store.dependentsOf(ambientTenant(), root.id)), root];
    await store.markSessionsDeleted(
      ambientTenant(),
      tree.map((s) => s.id),
      1_000,
    );

    assert.deepEqual(await store.listByParticipant(owner), [], "nenhum da árvore aparece na listagem");
    assert.equal(await store.getForParticipant(child.id, owner), null, "o subagente não abre direto");
    assert.equal(await store.getForParticipant(grandchild.id, owner), null, "nem o neto");
    const purge = new Set(await store.listDeletedBefore(ambientTenant(), 2_000));
    for (const s of [root, child, grandchild]) assert.ok(purge.has(s.id), "a árvore inteira vai para a purga");
  });

  test(
    `${backend.name}: um chat apagado chega ao orquestrador marcado, que recusa o turno`,
    { skip: backend.skip },
    async () => {
      const store = backend.make();
      const owner = `alice-${randomUUID()}`;
      const session = await store.getOrCreateByThread(`web:${owner}:t`, "dm", scopeId("personal", owner));

      await store.markSessionsDeleted(ambientTenant(), [session.id], 1_000);

      assert.equal((await store.get(session.id))?.deletedAt, 1_000);
      assert.equal((await store.getByThread(`web:${owner}:t`))?.deletedAt, 1_000);
    },
  );
}
