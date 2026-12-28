import assert from "node:assert/strict";
import { test } from "node:test";
import { browserEnv } from "./browser-env.ts";

const row = (id: string, threadRef: string, extra: Record<string, unknown> = {}) => ({
  id,
  threadRef,
  type: "dm",
  scopeId: "personal:alex",
  surface: "web",
  title: `Chat ${id}`,
  createdAt: 1,
  lastActivityAt: 1,
  ...extra,
});

const chat = (n: number) => `web:alex:00000000-0000-4000-8000-00000000000${n}`;

async function sidebar(rows: ReturnType<typeof row>[], onDelete: (id: string) => Response) {
  const removed = new Set<string>();
  const env = await browserEnv({
    dom: { url: "http://localhost/web-ui/" },
    html: '<!doctype html><div id="app"></div><main id="main"></main><div id="list"></div>',
    fetch: async (input, init) => {
      const path = String(input);
      if (init?.method === "DELETE") {
        const id = path.split("/").at(-1)!;
        const response = onDelete(id);
        if (response.status !== 409) removed.add(id);
        return response;
      }
      if (path.startsWith("/api/sessions?")) return Response.json({ sessions: rows.filter((r) => !removed.has(r.id)) });
      return Response.json({ contexts: [] });
    },
  });
  const { appState } = await env.vite.ssrLoadModule("/src/shell-state.ts");
  const { sessionsState, refreshSessions, renderList } = await env.vite.ssrLoadModule("/src/sessions.ts");
  appState.me = { user: "alex", personalScope: "personal:alex", org: "acme" };
  const list = env.win.document.querySelector<HTMLElement>("#list")!;
  appState.listEl = list;
  await refreshSessions({ silent: true });
  const deleteButton = (id: string): HTMLButtonElement | undefined => {
    sessionsState.openMenuId = id;
    renderList();
    assert.ok(list.querySelector(".chat-menu"), `the options menu of ${id} is open`);
    return [...list.querySelectorAll<HTMLButtonElement>(".chat-menu .session-menu-option")].find(
      (button) => button.textContent?.trim() === "Delete",
    );
  };
  const ids = () => sessionsState.list.map((s: { id: string }) => s.id);
  return { ...env, deleteButton, ids };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

test("Delete is offered only for the person's own ordinary web chats", async () => {
  const kept = [
    row("main", "web:alex:main:personal"),
    row("inbox", "web:alex:inbox"),
    row("home", "web:alex:direct"),
    row("meeting", "web:alex:meeting:00000000-0000-4000-8000-000000000001"),
    row("app", "web:alex:app-edit:painel"),
    row("slack", "dm:D1", { surface: "slack" }),
    row("channel", chat(9), { type: "channel", scopeId: "channel:C1" }),
  ];
  const own = [row("own", chat(1)), row("welcome", `web:alex:welcome:${crypto.randomUUID()}`)];
  const { deleteButton, close } = await sidebar([...own, ...kept], () => Response.json({}));
  try {
    for (const { id } of own) assert.ok(deleteButton(id), id);
    for (const { id } of kept) assert.equal(deleteButton(id), undefined, id);
  } finally {
    await close();
  }
});

test("Delete asks first, then removes the chat; a refusal keeps it and says why", async () => {
  const calls: string[] = [];
  const { win, deleteButton, ids, close } = await sidebar(
    [row("a", chat(1)), row("b", chat(2)), row("gone", chat(3))],
    (id) => {
      calls.push(id);
      if (id === "gone") return Response.json({ error: "not_found" }, { status: 404 });
      return id === "a"
        ? Response.json({ deleted: true })
        : Response.json({ error: "in_flight", message: "A turn is running" }, { status: 409 });
    },
  );
  try {
    win.confirm = () => false;
    deleteButton("a")!.click();
    await settle();
    assert.deepEqual(calls, []);

    win.confirm = () => true;
    deleteButton("a")!.click();
    await settle();
    assert.deepEqual(calls, ["a"]);
    assert.deepEqual(ids(), ["b", "gone"]);

    deleteButton("b")!.click();
    await settle();
    assert.deepEqual(ids(), ["b", "gone"]);
    assert.match(win.document.body.textContent ?? "", /A turn is running/);

    deleteButton("gone")!.click();
    await settle();
    assert.ok(!ids().includes("gone"));
  } finally {
    await close();
  }
});
