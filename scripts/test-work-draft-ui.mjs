// Browser tests for /work/draft ("Preparar item"):
// 1. When work is false, the Trabalho entry is hidden and /work/draft shows "not configured".
// 2. The page makes no API request of its own (only the frame's shared capabilities/viewer-mode
//    reads), even while editing all three kinds, applying the local template, and copying.
// 3. Typed draft text survives a real refetch of the frame's capabilities query.
// 4. A refused clipboard write selects the preview for manual copying (on Tarefa and História).
// 5. Frame entry, lang="pt-BR", Sprint multi-candidate fallback, non-reused CA/CT numbering,
//    template refusal over existing criteria, and no document overflow at 1440px and 390px.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import {
  answerShared,
  assertNoUnknown,
  capabilitiesBody,
  failUnknown,
  viewerModeBody,
} from "./lib/api-responders.mjs";

const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, "Set SCOTTY_TEST_URL to an isolated server started from the current build");

const browser = await chromium.launch();
let step = "start";
let context;
let page;

async function eventually(check, label, timeout = 8000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
    } catch (error) {
      last = error;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`${step}: ${label}${last ? ` (${last.message})` : ""}`);
}

async function openScenario({
  width = 1440,
  work = true,
  refuseClipboard = false,
  actorForGet = (n) => (n >= 2 ? "reviewer-refetched" : "reviewer"),
} = {}) {
  if (context) {
    try {
      await context.close();
    } catch {}
  }
  context = await browser.newContext({ viewport: { width, height: 1000 } });
  page = await context.newPage();
  page.setDefaultTimeout(10_000);

  if (refuseClipboard) {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: () =>
            Promise.reject(new DOMException("Clipboard write denied", "NotAllowedError")),
        },
      });
    });
  }

  const state = { capsGets: 0, requests: [] };
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const method = request.method();
    const path = new URL(request.url()).pathname;
    state.requests.push(`${method} ${path}`);

    if (method === "GET" && path === "/api/capabilities") {
      state.capsGets += 1;
      return route.fulfill({
        json: capabilitiesBody({ work, humanActor: actorForGet(state.capsGets) }),
      });
    }
    if (method === "GET" && path === "/api/viewer-mode") {
      return route.fulfill({ json: viewerModeBody({ readOnly: false }) });
    }
    if (await answerShared(route, { capabilities: { work }, readOnly: false })) return;
    return failUnknown(route);
  });

  return state;
}

async function checkNoDocOverflow(label) {
  const dims = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  assert.ok(
    dims.scroll <= dims.client + 1,
    `${label}: no document overflow, saw ${JSON.stringify(dims)}`,
  );
}

try {
  // --- Case 1: work=false hides the entry and shows "not configured" ---
  step = "unconfigured state";
  let state = await openScenario({ width: 1440, work: false });
  await page.goto(`${base}/work/draft`);
  await page.getByText("A área de trabalho não está configurada.", { exact: true }).waitFor();
  assert.equal(
    await page.getByRole("link", { name: "Preparar item", exact: true }).count(),
    0,
    "Preparar item link is hidden when work is false",
  );
  assert.equal(
    await page.locator('[data-screen-label="Preparar item"]').count(),
    0,
    "draft editor does not mount when work is false",
  );
  assertNoUnknown(state.requests);

  // --- Case 2: No request made by the page itself + editing all three kinds + refetch survival ---
  step = "task editing, sprint rule, and frame entry";
  state = await openScenario({ width: 1440, work: true });
  await page.goto(`${base}/work/draft`);
  await page.locator('main[lang="pt-BR"][aria-label="Preparar item"]').waitFor();
  await page.locator('[data-screen-label="Preparar item"]').waitFor();

  const navLink = page
    .locator('aside[aria-label="Navegação principal"]:visible')
    .getByRole("link", { name: "Preparar item", exact: true });
  assert.equal(await navLink.count(), 1, "Preparar item entry visible in Trabalho group");
  assert.equal(
    await navLink.getAttribute("aria-current"),
    "page",
    "Preparar item entry is marked active on /work/draft",
  );
  // No collection/refresh button on the draft screen.
  assert.equal(
    await page.getByRole("button", { name: "Atualizar dados", exact: true }).count(),
    0,
    "draft screen renders no collection control",
  );

  // Type a task description and check title suggestion + preview.
  const descBox = page.getByLabel("Descrição", { exact: true });
  const titleBox = page.getByLabel("Título", { exact: true });
  await descBox.fill("Corrigir fila de reprocessamento\nDetalhes adicionais da tarefa");
  assert.equal(
    await titleBox.inputValue(),
    "Corrigir fila de reprocessamento",
    "title suggests first non-empty line of description",
  );
  const preview = page.locator("[data-draft-preview]");
  assert.ok(
    (await preview.textContent()).includes("Rascunho local de tarefa (rm_task)"),
    "task preview shows rm_task header",
  );

  // Manual title edit stops further suggestion.
  await titleBox.fill("Título definido manualmente");
  await descBox.fill("Nova primeira linha que não deve sobrescrever o título");
  assert.equal(
    await titleBox.inputValue(),
    "Título definido manualmente",
    "manual title edit stops automatic suggestion",
  );

  // Sprint context row: confirm single candidate, then add a second line -> falls back to Sugerido and disables confirm.
  const sprintRow = page.locator('[data-context-row="Sprint"]');
  const sprintInput = sprintRow.locator("textarea");
  const confirmBtn = sprintRow.getByRole("button", {
    name: "Confirmado no rascunho",
    exact: true,
  });
  const suggestedBtn = sprintRow.getByRole("button", { name: "Sugerido", exact: true });
  await sprintInput.fill("Sprint W48");
  await confirmBtn.click();
  assert.equal(
    await confirmBtn.getAttribute("aria-pressed"),
    "true",
    "single Sprint candidate can be confirmed",
  );
  await sprintInput.fill("Sprint W48\nSprint W49");
  assert.equal(
    await confirmBtn.isDisabled(),
    true,
    "Confirmado no rascunho is disabled when Sprint has multiple candidates",
  );
  assert.equal(
    await suggestedBtn.getAttribute("aria-pressed"),
    "true",
    "previously confirmed Sprint falls back to Sugerido on second candidate",
  );
  assert.ok(
    (await preview.textContent()).includes("Sprint: Sprint W48 | Sprint W49 (Sugerido)"),
    "preview reflects Sprint fallback",
  );

  // Switch to Bug and verify environment control and header.
  step = "bug editing";
  await page.getByRole("button", { name: "Bug", exact: true }).click();
  await page.getByRole("button", { name: "PROD", exact: true }).click();
  await page.getByLabel("Título", { exact: true }).fill("Erro ao salvar filtro");
  assert.ok(
    (await preview.textContent()).includes("Rascunho local de bug (rm_bug)"),
    "bug preview shows rm_bug header",
  );
  assert.ok(
    (await preview.textContent()).includes("Ambiente: PROD"),
    "bug preview shows selected environment",
  );

  // Switch to História: apply fixed template, check refusal over existing criteria, check monotonic CA numbering.
  step = "story template and numbering";
  await page.getByRole("button", { name: "História", exact: true }).click();
  const exampleBtn = page.getByRole("button", {
    name: "Modelo opcional: exportação de CSV filtrado",
    exact: true,
  });
  await exampleBtn.click();
  assert.equal(
    await page.locator("[data-criterion-id]").count(),
    2,
    "template adds two criteria",
  );
  assert.equal(
    await page.locator("[data-scenario-id]").count(),
    1,
    "template adds one scenario",
  );
  const precheckText = await page.locator("[data-precheck-list]").textContent();
  assert.ok(
    precheckText.includes("CA-02 é vago:"),
    "pre-check flags template's vague criterion CA-02",
  );
  assert.ok(
    precheckText.includes("CA-02 não tem cenário de teste."),
    "pre-check flags CA-02 missing scenario",
  );

  // Second click refuses to add over existing criteria/scenarios.
  await exampleBtn.click();
  await page.locator("[data-example-message]").waitFor();
  assert.equal(
    await page.locator("[data-criterion-id]").count(),
    2,
    "refused template does not duplicate criteria",
  );

  // Removing CA-01 and adding a criterion yields CA-03 (never reusing CA-01).
  await page.getByRole("button", { name: "Remover critério CA-01", exact: true }).click();
  await page.getByRole("button", { name: "Adicionar CA", exact: true }).click();
  const caIds = await page
    .locator("[data-criterion-id]")
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-criterion-id")));
  assert.deepEqual(caIds, ["CA-02", "CA-03"], "removed CA-01 is never reused");

  // Type a custom marker in Objetivo da demanda and trigger a real refetch of the frame's capabilities query.
  step = "typing survives frame refetch";
  const objetivoBox = page.getByLabel("Objetivo da demanda", { exact: true });
  const typedMarker = "Exportar relatório mensal de auditoria sem perder digitação";
  await objetivoBox.fill(typedMarker);

  const getsBefore = state.capsGets;
  await eventually(
    async () => {
      await page.evaluate(() => {
        window.dispatchEvent(new Event("visibilitychange"));
      });
      if (state.capsGets <= getsBefore) return false;
      const actorVisible = await page
        .locator('aside[aria-label="Navegação principal"]:visible')
        .getByText("reviewer-refetched", { exact: true })
        .count();
      return actorVisible >= 1;
    },
    "frame capabilities refetched and updated the sidebar actor",
    8000,
  );

  assert.equal(
    await objetivoBox.inputValue(),
    typedMarker,
    "story textarea text stays intact after frame capabilities refetch",
  );
  assert.ok(
    (await preview.textContent()).includes(typedMarker),
    "story preview stays intact after frame capabilities refetch",
  );

  // Switch back to Tarefa and verify the task text typed before the refetch also survived.
  await page.getByRole("button", { name: "Tarefa", exact: true }).click();
  assert.equal(
    await page.getByLabel("Título", { exact: true }).inputValue(),
    "Título definido manualmente",
    "task draft text also survived the frame refetch",
  );

  // Verify the page made NO API request of its own. The frame reads /api/capabilities and
  // /api/viewer-mode, and the snapshot for the Incidentes entry's count; none of those is the page's.
  step = "no page-owned API request";
  const pageRequests = state.requests.filter(
    (r) => r !== "GET /api/capabilities" && r !== "GET /api/viewer-mode" && r !== "GET /api/work/snapshot",
  );
  assert.deepEqual(
    pageRequests,
    [],
    `draft page makes no request of its own, saw ${JSON.stringify(pageRequests)}`,
  );
  assertNoUnknown(state.requests);
  await checkNoDocOverflow("1440 /work/draft");

  // --- Case 3: Refused clipboard write selects the preview ---
  step = "clipboard refused selects preview (Tarefa)";
  state = await openScenario({ width: 1440, work: true, refuseClipboard: true });
  await page.goto(`${base}/work/draft`);
  await page.locator('[data-screen-label="Preparar item"]').waitFor();
  await page.getByLabel("Descrição", { exact: true }).fill("Texto para testar seleção manual");
  await page.getByRole("button", { name: "Copiar rascunho", exact: true }).click();
  await page
    .getByText("Não foi possível copiar. O texto foi selecionado para cópia manual.", {
      exact: true,
    })
    .waitFor();

  const taskSelection = await page.evaluate(() => {
    const pre = document.querySelector("[data-draft-preview]");
    const sel = window.getSelection();
    return {
      selected: sel ? sel.toString() : "",
      expected: pre ? pre.textContent : "",
      insidePreview:
        Boolean(pre && sel && sel.rangeCount > 0 && pre.contains(sel.getRangeAt(0).commonAncestorContainer)),
    };
  });
  assert.equal(taskSelection.insidePreview, true, "selection sits inside the preview element");
  assert.equal(
    taskSelection.selected,
    taskSelection.expected,
    "refused clipboard write selects the full Tarefa preview text",
  );

  step = "clipboard refused selects preview (História)";
  await page.getByRole("button", { name: "História", exact: true }).click();
  await page
    .getByRole("button", { name: "Modelo opcional: exportação de CSV filtrado", exact: true })
    .click();
  await page.getByRole("button", { name: "Copiar história inteira", exact: true }).click();
  await page
    .getByText("Não foi possível copiar. O texto foi selecionado para cópia manual.", {
      exact: true,
    })
    .waitFor();

  const storySelection = await page.evaluate(() => {
    const pre = document.querySelector("[data-draft-preview]");
    const sel = window.getSelection();
    return {
      selected: sel ? sel.toString() : "",
      expected: pre ? pre.textContent : "",
      insidePreview:
        Boolean(pre && sel && sel.rangeCount > 0 && pre.contains(sel.getRangeAt(0).commonAncestorContainer)),
    };
  });
  assert.equal(
    storySelection.insidePreview,
    true,
    "story selection sits inside the preview element",
  );
  assert.equal(
    storySelection.selected,
    storySelection.expected,
    "refused clipboard write selects the full História preview text",
  );
  assertNoUnknown(state.requests);

  // --- Case 4: Narrow viewport (390px) shows Preparar item in strip with no horizontal overflow ---
  step = "390px responsive layout";
  state = await openScenario({ width: 390, work: true });
  await page.goto(`${base}/work/draft`);
  await page.locator('[data-screen-label="Preparar item"]').waitFor();
  const stripNav = page.locator('nav[aria-label="Principal"]:visible').last();
  assert.equal(
    await stripNav.getByRole("link", { name: "Preparar item", exact: true }).count(),
    1,
    "Preparar item appears in the narrow strip when work is true",
  );
  await checkNoDocOverflow("390 /work/draft");
  assertNoUnknown(state.requests);

  console.log(
    "PASS work-draft-ui: unconfigured state, no page requests, refetch survival, refused clipboard selection, and responsive layout",
  );
} catch (error) {
  console.error(`FAIL at step "${step}": ${error.stack ?? error}`);
  process.exitCode = 1;
} finally {
  try {
    await context?.close();
  } catch {}
  await browser.close();
}
