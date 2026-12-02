// The "Ajustes" page at /settings, where projects are listed, added and removed.
// - the frame's footer links to it as "Ajustes";
// - one row per registered project with its name and folder, and "Nenhum .beads
//   encontrado" for a folder with no tracker; the page never asks Doctor;
// - a project whose tracker folder is missing is removed, after the launcher's
//   confirmation, and the page stays on Ajustes; dismissing it removes nothing;
// - in viewer mode, removing a project takes it out of the switcher, and adding one
//   through the switcher's folder browser puts it there with its count, both without a
//   reload;
// - an empty registry shows "Adicione seu primeiro projeto", which opens the browser.
//
// Run without SCOTTY_READ_ONLY: viewer mode goes through this context's viewer-mode
// cookie. The registry is the server's own: the test registers throwaway folders under
// os.tmpdir() through POST /api/projects and removes them in finally. Every other /api/
// read is a fixture, and a request for a project the test did not register fails by name.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { answerShared, failUnknown } from "./lib/api-responders.mjs";

const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, "Set SCOTTY_TEST_URL to an isolated server started from the current build");

const T = "2026-09-01T00:00:00Z";
const own = (id, title, extra = {}) => ({
  id, title, description: "", status: "open", priority: 2, issue_type: "task", assignee: "",
  labels: [], comments: [], dependencies: [], created_by: "reviewer", created_at: T, updated_at: T,
  ...extra,
});
// Keyed by folder name, which is the name the registry gives a project. Open counts:
// alpha-app 2, beta-tools 3 (a closed one besides), new-repo 4.
const BEADS = {
  "alpha-app": [own("a-1", "Alpha first"), own("a-2", "Alpha second")],
  "beta-tools": [
    own("b-1", "Beta first"), own("b-2", "Beta second"), own("b-3", "Beta third"),
    own("b-4", "Beta closed", { status: "closed" }),
  ],
  "new-repo": [own("n-1", "New first"), own("n-2", "New second"), own("n-3", "New third"), own("n-4", "New fourth")],
};
const META = { kind: "br", humanActor: "reviewer", humanAllowlist: ["reviewer"], pollIntervalMs: 300_000 };

const root = fs.mkdtempSync(path.join(os.tmpdir(), "settings-"));
/** Every project this test registered, by id. Only these are ever removed or opened. */
const registered = new Map();
/** The ids still in the registry, which is what the merged-list fixture answers with. */
const live = new Set();

function trackerFolder(name) {
  const dir = path.join(root, name);
  fs.mkdirSync(path.join(dir, ".beads"), { recursive: true });
  return dir;
}

async function register(name) {
  const dir = trackerFolder(name);
  const res = await fetch(`${base}/api/projects`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: dir }),
  });
  assert.equal(res.status, 201, `registering ${name} answers 201`);
  const entry = await res.json();
  registered.set(entry.id, entry);
  live.add(entry.id);
  return entry;
}

async function registry() {
  const res = await fetch(`${base}/api/projects`);
  assert.equal(res.status, 200, "GET /api/projects answers 200");
  return (await res.json()).projects;
}

function mergedBeads() {
  const projects = [...live].map((id) => registered.get(id)).filter((p) => BEADS[p.name]);
  return {
    beads: projects.flatMap((p) => BEADS[p.name].map((b) => ({
      ...structuredClone(b), id: `${p.id}:${b.id}`, local_id: b.id, project: { id: p.id, name: p.name },
    }))),
    projects: projects.map((p) => ({ id: p.id, name: p.name, kind: "br", count: BEADS[p.name].length })),
    failed: [],
  };
}

const browser = await chromium.launch();
let step = "start";
let context;
let page;

async function openScenario({ readOnly = false, emptyRegistry = false, addFolder = null } = {}) {
  if (context) try { await context.close(); } catch {}
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const state = { errors: [], requests: [], deletes: [], posts: [] };
  page.on("pageerror", (e) => state.errors.push(`${step}: ${e.message}`));
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const method = request.method();
    const pathname = new URL(request.url()).pathname;
    state.requests.push(`${method} ${pathname}`);
    if (await answerShared(route, { readOnly, allBeads: { ...mergedBeads(), readOnly } })) return;
    if (pathname === "/api/projects" && method === "GET") {
      if (emptyRegistry) return route.fulfill({ json: { projects: [] } });
      return route.continue();
    }
    if (pathname === "/api/projects" && method === "POST") {
      const response = await route.fetch();
      const body = await response.json();
      state.posts.push(response.status());
      if (response.status() === 201) {
        registered.set(body.id, body);
        live.add(body.id);
      }
      return route.fulfill({ response });
    }
    const removal = pathname.match(/^\/api\/projects\/([^/]+)$/);
    if (removal && method === "DELETE" && registered.has(decodeURIComponent(removal[1]))) {
      const id = decodeURIComponent(removal[1]);
      const response = await route.fetch();
      state.deletes.push({ id, status: response.status() });
      if (response.status() === 200) live.delete(id);
      return route.fulfill({ response });
    }
    if (pathname === "/api/fs" && method === "GET" && addFolder) {
      return route.fulfill({ json: { path: addFolder, parent: root, home: root, hasBeads: true, entries: [] } });
    }
    if (pathname.endsWith("/beads/stream")) return route.abort();
    const projectRead = pathname.match(/^\/api\/p\/([^/]+)\/(beads|order|activity|gamification)$/);
    if (projectRead && method === "GET" && registered.has(decodeURIComponent(projectRead[1]))) {
      const project = registered.get(decodeURIComponent(projectRead[1]));
      if (projectRead[2] === "beads") {
        return route.fulfill({ json: { beads: structuredClone(BEADS[project.name] ?? []), meta: META } });
      }
      if (projectRead[2] === "order") return route.fulfill({ json: { orders: {} } });
      if (projectRead[2] === "activity") return route.fulfill({ json: { items: [] } });
      return route.fulfill({ json: { you: { level: 1, xp: 0, progress: 0, closed: 0, span: 100, intoLevel: 0 }, earned: [] } });
    }
    return failUnknown(route);
  });
  return state;
}

async function eventually(check, label, timeout = 5000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try { if (await check()) return; } catch (error) { last = error; }
    await new Promise((r) => setTimeout(r, 40));
  }
  assert.fail(`${step}: ${label}${last ? ` (${last.message})` : ""}`);
}

const sidebar = () => page.locator('aside[aria-label="Navegação principal"]:visible');
const ajustes = () => page.locator('main[aria-label="Ajustes"]');
const rowFor = (name) => ajustes().getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });
const switcher = () => page.getByRole("button", { name: /^Select project, current project/ }).first();
const menuItem = (name) => page.getByRole("menuitem", { name: new RegExp(name) });
const banner = () => page.getByRole("button", { name: "Read Only Mode", exact: true });

/** The number or dash the switcher shows for an item, read without the item's name. */
async function countIn(name) {
  const text = await menuItem(name).innerText();
  return text.replace(name, "").trim();
}

async function openSwitcher() {
  await switcher().click();
  await page.getByRole("menuitem").first().waitFor();
}

async function goToAjustes() {
  // The board area shows the rail, which has no footer: open the sidebar first.
  const expand = page.getByRole("button", { name: "Expandir a navegação", exact: true });
  if (await expand.count()) await expand.click();
  await sidebar().getByRole("link", { name: "Ajustes", exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/settings");
  await ajustes().waitFor();
}

async function removeConfirmed(project) {
  page.once("dialog", (dialog) => dialog.accept());
  const answered = page.waitForResponse((r) =>
    r.url().endsWith(`/api/projects/${encodeURIComponent(project.id)}`) && r.request().method() === "DELETE");
  await rowFor(project.name).getByRole("button", { name: `Remover ${project.name}`, exact: true }).click();
  assert.equal((await answered).status(), 200, `removing ${project.name} answers 200`);
}

try {
  const alpha = await register("alpha-app");
  const beta = await register("beta-tools");
  const gone = await register("gone-repo");
  // Registration needs a tracker; the folder loses it afterwards, as a deleted checkout would.
  fs.rmSync(path.join(root, "gone-repo"), { recursive: true, force: true });

  step = "the frame's footer links to Ajustes";
  let state = await openScenario();
  await page.goto(`${base}/`);
  const footerLink = sidebar().getByRole("link", { name: "Ajustes", exact: true });
  await footerLink.click();
  await page.waitForURL((u) => u.pathname === "/settings");
  await ajustes().waitFor();
  assert.equal(await ajustes().getAttribute("lang"), "pt-BR", "the page's text is marked Portuguese");
  assert.equal(await footerLink.getAttribute("aria-current"), "page", "the footer link is the current page");

  step = "every registered project is listed with its folder, and a missing tracker says so";
  const listed = await registry();
  assert.equal(listed.find((p) => p.id === gone.id)?.hasBeads, false, "the registry reports gone-repo without a tracker");
  await eventually(async () => (await ajustes().getByRole("listitem").count()) === listed.length,
    `one row per registered project (${listed.length})`);
  for (const p of listed) {
    const row = rowFor(p.name);
    assert.equal(await row.count(), 1, `one row for ${p.name}`);
    const text = await row.innerText();
    assert.ok(text.includes(p.path), `the row for ${p.name} shows its folder ${p.path}, saw ${JSON.stringify(text)}`);
    assert.equal(await row.getByText("Nenhum .beads encontrado", { exact: true }).count(), p.hasBeads ? 0 : 1,
      `${p.name} ${p.hasBeads ? "has a tracker" : "says it has no tracker"}`);
  }
  assert.deepEqual(state.requests.filter((r) => r.includes("/doctor") || r.includes("/api/p/")), [],
    "the page reads the registry alone and never asks Doctor");

  step = "dismissing the confirmation keeps the project";
  const dialogs = [];
  page.once("dialog", (dialog) => { dialogs.push(dialog.message()); return dialog.dismiss(); });
  await rowFor(gone.name).getByRole("button", { name: `Remover ${gone.name}`, exact: true }).click();
  await eventually(async () => dialogs.length === 1, "the remove button asks first");
  assert.equal(dialogs[0], `Remover "${gone.name}" da lista? Isso não apaga nenhum arquivo.`, "the launcher's confirmation, in Portuguese");
  assert.deepEqual(state.deletes, [], "a dismissed confirmation removes nothing");
  assert.equal(await rowFor(gone.name).count(), 1, "the row stays after a dismissed confirmation");

  step = "a project whose tracker folder is missing is removed, and the page stays on Ajustes";
  await removeConfirmed(gone);
  await rowFor(gone.name).waitFor({ state: "detached" });
  assert.equal(new URL(page.url()).pathname, "/settings", "the page stays on Ajustes");
  assert.ok(!(await registry()).some((p) => p.id === gone.id), "the registry no longer lists gone-repo");
  for (const p of [alpha, beta]) assert.equal(await rowFor(p.name).count(), 1, `${p.name} is still listed`);
  assert.deepEqual(state.errors, [], "no page errors on Ajustes");

  // Date.now is held still from here on, so no cached read goes stale by itself: a list
  // the switcher shows after a removal or an add is fresh only because the page
  // invalidated it. Timers keep running.
  step = "viewer mode: this context's cookie makes the server read-only";
  const addFolder = trackerFolder("new-repo");
  state = await openScenario({ readOnly: true, addFolder });
  await page.clock.setFixedTime(new Date("2026-09-01T12:00:00Z"));
  assert.equal((await context.request.put(`${base}/api/viewer-mode`, { data: { readOnly: true } })).status(), 200);
  assert.equal((await (await context.request.get(`${base}/api/viewer-mode`)).json()).readOnly, true,
    "the server sees this context as read-only");

  step = "the switcher lists both projects before the removal";
  await page.goto(`${base}/all`);
  await banner().waitFor();
  await page.locator(`[data-keyboard-bead-id="${beta.id}:b-1"]`).waitFor();
  await page.evaluate(() => { window.__settingsNoReload = true; });
  await openSwitcher();
  await menuItem(beta.name).waitFor();
  assert.equal(await countIn("All projects"), "5", "All projects counts alpha's 2 and beta's 3 open beads");
  await page.keyboard.press("Escape");

  step = "removing in viewer mode";
  await goToAjustes();
  await removeConfirmed(beta);
  await rowFor(beta.name).waitFor({ state: "detached" });
  assert.equal(new URL(page.url()).pathname, "/settings", "the page stays on Ajustes");

  step = "the switcher no longer lists the removed project, without a reload";
  await sidebar().getByRole("link", { name: "Tarefas", exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/all");
  await page.locator(`[data-keyboard-bead-id="${alpha.id}:a-1"]`).waitFor();
  await eventually(async () => (await page.locator(`[data-keyboard-bead-id="${beta.id}:b-1"]`).count()) === 0,
    "the board drops the removed project's beads");
  await openSwitcher();
  await menuItem(alpha.name).waitFor();
  assert.equal(await menuItem(beta.name).count(), 0, "the switcher no longer lists beta-tools");
  await eventually(async () => (await countIn("All projects")) === "2", "All projects counts alpha's 2 open beads alone");
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => window.__settingsNoReload), true, "no reload happened");

  step = "Adicionar projeto opens the switcher's folder browser and adds in viewer mode";
  await goToAjustes();
  await ajustes().getByRole("button", { name: "Adicionar projeto", exact: true }).click();
  const browserDialog = page.getByRole("dialog", { name: "Add a project", exact: true });
  await browserDialog.waitFor();
  await browserDialog.getByLabel("Folder path", { exact: true }).waitFor();
  const addButton = browserDialog.getByRole("button", { name: "Add this folder", exact: true });
  await eventually(async () => await addButton.isEnabled(), "the browser offers the folder with a tracker");
  const posted = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/projects" && r.request().method() === "POST");
  await addButton.click();
  const postedResponse = await posted;
  assert.equal(postedResponse.status(), 201, "adding answers 201 in viewer mode");
  const added = await postedResponse.json();
  assert.equal(added.name, "new-repo", "the folder the browser offered was added");
  await page.waitForURL((u) => u.pathname === `/p/${added.id}`);
  await page.locator('[data-keyboard-bead-id="n-1"]').waitFor();
  await openSwitcher();
  await menuItem(added.name).waitFor();
  await eventually(async () => (await countIn(added.name)) === "4", "the switcher counts the added project's 4 open beads");
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => window.__settingsNoReload), true, "no reload happened");
  assert.deepEqual(state.errors, [], "no page errors in viewer mode");

  step = "an empty registry shows the first-project invitation";
  state = await openScenario({ emptyRegistry: true, addFolder });
  await page.goto(`${base}/settings`);
  const invitation = ajustes().getByRole("button", { name: "Adicione seu primeiro projeto", exact: true });
  await invitation.waitFor();
  assert.equal(await ajustes().getByRole("listitem").count(), 0, "no rows with an empty registry");
  await invitation.click();
  await page.getByRole("dialog", { name: "Add a project", exact: true }).waitFor();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("dialog", { name: "Add a project", exact: true }).waitFor({ state: "detached" });
  assert.deepEqual(state.errors, [], "no page errors with an empty registry");

  console.log("PASS settings projects: footer link, rows with folders and the missing tracker, confirmed removal on Ajustes, viewer-mode removal and add reach the switcher without a reload, empty state");
} catch (error) {
  console.error(`FAIL at step "${step}": ${error.stack ?? error}`);
  process.exitCode = 1;
} finally {
  try { await context?.close(); } catch {}
  await browser.close();
  for (const id of live) await fetch(`${base}/api/projects/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
  fs.rmSync(root, { recursive: true, force: true });
}
