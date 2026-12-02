// Pure unit tests for lib/work-draft.ts (rules table H: Preparar item).
// No build and no server: loads lib/work-draft.ts through transpile-then-vm.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";

function loadPureModule(name) {
  const exports = {};
  const source = fs.readFileSync(new URL(`../lib/${name}.ts`, import.meta.url), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const wrapper = vm.runInThisContext(`(function (exports, require) {\n${code}\n})`, {
    filename: `lib/${name}.ts`,
  });
  wrapper(exports, (id) => {
    throw new Error(`lib/${name}.ts must stay pure; unexpected import ${id}`);
  });
  return exports;
}

const draft = loadPureModule("work-draft");

// 1. Task title suggestion: first non-empty line, 100 code points max, cut to 99 + ellipsis,
// and stopped permanently on first manual edit.
{
  assert.equal(draft.suggestTaskTitle(""), "", "empty description suggests empty title");
  assert.equal(draft.suggestTaskTitle("   \n\t\n  "), "", "blank lines suggest empty title");
  assert.equal(
    draft.suggestTaskTitle("\n  \n  Ajustar fila de envio  \nSegunda linha ignorada"),
    "Ajustar fila de envio",
    "suggests trimmed first non-empty line",
  );

  const exact100Ascii = "a".repeat(100);
  assert.equal(
    draft.suggestTaskTitle(exact100Ascii),
    exact100Ascii,
    "100 ASCII code points are kept without ellipsis",
  );

  const over100Ascii = "b".repeat(101);
  assert.equal(
    draft.suggestTaskTitle(over100Ascii),
    `${"b".repeat(99)}…`,
    "101 ASCII code points are cut to 99 plus ellipsis",
  );

  // Surrogate pairs: each emoji is 2 UTF-16 code units but 1 Unicode code point.
  const exact100Emoji = "🚀".repeat(100);
  assert.equal(exact100Emoji.length, 200, "sanity check: 100 emojis take 200 UTF-16 units");
  assert.equal(
    draft.suggestTaskTitle(exact100Emoji),
    exact100Emoji,
    "100 emoji code points are not cut despite 200 UTF-16 units",
  );

  const over100Emoji = "🚀".repeat(101);
  const cutEmoji = draft.suggestTaskTitle(over100Emoji);
  assert.equal(
    cutEmoji,
    `${"🚀".repeat(99)}…`,
    "101 emoji code points are cut to 99 emojis plus ellipsis without splitting surrogates",
  );
  assert.equal(Array.from(cutEmoji).length, 100, "cut title has 99 code points plus 1 ellipsis");

  let task = draft.createInitialTaskDraft();
  task = draft.editTaskDescription(task, "Primeira descrição\nDetalhes");
  assert.equal(draft.resolveTaskTitle(task), "Primeira descrição", "title follows description before edit");
  task = draft.editTaskDescription(task, "Segunda descrição");
  assert.equal(draft.resolveTaskTitle(task), "Segunda descrição", "title still follows description before edit");

  task = draft.editTaskTitle(task, "Título manual");
  assert.equal(task.titleEdited, true, "manual edit flips titleEdited");
  assert.equal(draft.resolveTaskTitle(task), "Título manual", "manual title is returned");
  task = draft.editTaskDescription(task, "Terceira descrição depois da edição");
  assert.equal(
    draft.resolveTaskTitle(task),
    "Título manual",
    "description edit after manual title edit no longer overwrites title",
  );

  task = draft.editTaskTitle(task, "");
  task = draft.editTaskDescription(task, "Quarta descrição");
  assert.equal(
    draft.resolveTaskTitle(task),
    "",
    "clearing the title manually still keeps suggestion stopped for the page's life",
  );
}

// 2. Context rows & Sprint multi-candidate confirmation rule.
{
  let ctx = draft.createInitialContextRows();
  assert.deepEqual(
    ctx.map((r) => r.key),
    ["Squad", "Sprint", "Oferta", "Prioridade", "Wave"],
    "context rows keep rules table H order",
  );
  assert.ok(
    ctx.every((r) => r.status === "Pendente" && r.value === ""),
    "context rows start empty and Pendente",
  );

  // Single sprint candidate can be confirmed (trailing blank lines ignored).
  ctx = draft.setContextRowValue(ctx, "Sprint", "Sprint W48\n\n");
  assert.equal(
    draft.canConfirmContextRow(ctx.find((r) => r.key === "Sprint")),
    true,
    "one Sprint candidate allows Confirmado no rascunho",
  );
  ctx = draft.setContextRowStatus(ctx, "Sprint", "Confirmado no rascunho");
  assert.equal(
    ctx.find((r) => r.key === "Sprint").status,
    "Confirmado no rascunho",
    "single Sprint candidate accepts Confirmado no rascunho",
  );

  // Typing a second candidate falls back from Confirmado no rascunho to Sugerido.
  ctx = draft.setContextRowValue(ctx, "Sprint", "Sprint W48\nSprint W49");
  assert.equal(
    draft.canConfirmContextRow(ctx.find((r) => r.key === "Sprint")),
    false,
    "two Sprint candidates disallow Confirmado no rascunho",
  );
  assert.equal(
    ctx.find((r) => r.key === "Sprint").status,
    "Sugerido",
    "Confirmado no rascunho falls back to Sugerido once a second Sprint candidate is typed",
  );

  // Trying to pick Confirmado no rascunho while >1 candidate is refused.
  ctx = draft.setContextRowStatus(ctx, "Sprint", "Pendente");
  ctx = draft.setContextRowStatus(ctx, "Sprint", "Confirmado no rascunho");
  assert.equal(
    ctx.find((r) => r.key === "Sprint").status,
    "Pendente",
    "Confirmado no rascunho cannot be picked when Sprint has multiple candidates",
  );

  // Non-Sprint rows still accept Confirmado no rascunho.
  ctx = draft.setContextRowValue(ctx, "Squad", "Squad A");
  ctx = draft.setContextRowStatus(ctx, "Squad", "Confirmado no rascunho");
  assert.equal(
    ctx.find((r) => r.key === "Squad").status,
    "Confirmado no rascunho",
    "Squad accepts Confirmado no rascunho",
  );

  // Direct formatting also normalizes an unnormalized multi-candidate Sprint row.
  const rawPreview = draft.formatContextLines([
    { key: "Sprint", value: "W48\nW49", status: "Confirmado no rascunho" },
  ]);
  assert.equal(
    rawPreview,
    "Sprint: W48 | W49 (Sugerido)",
    "formatting normalizes multi-candidate Sprint status to Sugerido",
  );
}

// 3. Task and Bug previews.
{
  const emptyTaskPreview = draft.formatTaskPreview(
    draft.createInitialTaskDraft(),
    draft.createInitialContextRows(),
  );
  assert.ok(
    emptyTaskPreview.startsWith(
      `Rascunho local de tarefa (rm_task)\n${draft.LOCAL_CONFIRMATION_NOTE}\n\nTítulo: Pendente`,
    ),
    "task preview opens with header, local confirmation note, and Pendente title",
  );
  assert.ok(emptyTaskPreview.includes("Descrição:\nPendente"), "empty task description reads Pendente");
  assert.ok(
    emptyTaskPreview.includes("Resultado esperado:\nPendente"),
    "empty task result reads Pendente",
  );
  assert.ok(emptyTaskPreview.includes("Squad: Pendente\nSprint: Pendente"), "empty context reads Pendente");

  const emptyBugPreview = draft.formatBugPreview(
    draft.createInitialBugDraft(),
    draft.createInitialContextRows(),
  );
  assert.ok(
    emptyBugPreview.startsWith(
      `Rascunho local de bug (rm_bug)\n${draft.LOCAL_CONFIRMATION_NOTE}\n\nTítulo: Pendente\nAmbiente: Pendente`,
    ),
    "bug preview opens with header, local confirmation note, title and environment",
  );
  for (const label of [
    "Precondições:",
    "Passos para reproduzir:",
    "Resultado observado:",
    "Resultado esperado:",
    "Frequência:",
    "Impacto:",
    "Evidência:",
    "Regressão:",
  ]) {
    assert.ok(emptyBugPreview.includes(`${label}\nPendente`), `bug preview includes ${label}`);
  }
}

// 4. Story sections, criteria and scenarios numbering (never reused after removal).
{
  assert.deepEqual(
    draft.STORY_SECTIONS.map((s) => s.label),
    [
      "Objetivo da demanda",
      "Contexto de negócio",
      "Sistemas/Componentes envolvidos",
      "Escopo da alteração",
      "Fora de escopo",
      "Plano de testes",
      "Impactos esperados",
    ],
    "story has the exact seven sections in rules table H order",
  );

  let story = draft.createInitialStoryDraft();
  story = draft.addCriterion(story, "Primeiro critério");
  story = draft.addCriterion(story, "Segundo critério");
  assert.deepEqual(
    story.criteria.map((c) => c.id),
    ["CA-01", "CA-02"],
    "criteria are numbered CA-01 onward",
  );

  story = draft.addScenario(story, { criterionId: "CA-01", condition: "c1", action: "a1", expected: "e1" });
  story = draft.addScenario(story, { criterionId: "CA-02", condition: "c2", action: "a2", expected: "e2" });
  assert.deepEqual(
    story.scenarios.map((s) => s.id),
    ["CT-01", "CT-02"],
    "scenarios are numbered CT-01 onward",
  );

  // Remove CA-01 and CT-01, then add new ones: numbers must NOT be reused.
  story = draft.removeCriterion(story, "CA-01");
  assert.equal(
    story.scenarios.find((s) => s.id === "CT-01").criterionId,
    null,
    "removing a criterion clears scenarios pointing to it",
  );
  assert.equal(
    story.scenarios.find((s) => s.id === "CT-02").criterionId,
    "CA-02",
    "removing a criterion leaves scenarios pointing to other criteria intact",
  );

  story = draft.addCriterion(story, "Terceiro critério");
  assert.deepEqual(
    story.criteria.map((c) => c.id),
    ["CA-02", "CA-03"],
    "removed criterion number CA-01 is never reused",
  );

  story = draft.removeScenario(story, "CT-01");
  story = draft.addScenario(story, { criterionId: "CA-03" });
  assert.deepEqual(
    story.scenarios.map((s) => s.id),
    ["CT-02", "CT-03"],
    "removed scenario number CT-01 is never reused",
  );

  // Even after removing every criterion, the counter never resets.
  story = draft.removeCriterion(story, "CA-02");
  story = draft.removeCriterion(story, "CA-03");
  story = draft.addCriterion(story, "Quarto critério");
  assert.deepEqual(
    story.criteria.map((c) => c.id),
    ["CA-04"],
    "removing all criteria does not reset numbering",
  );
}

// 5. Pre-check order and all six vague patterns (ignoring case).
{
  const emptyCheck = draft.evaluateStoryPreCheck(draft.createInitialStoryDraft());
  assert.deepEqual(
    emptyCheck.issues,
    [
      "Seções vazias: Objetivo da demanda; Contexto de negócio; Sistemas/Componentes envolvidos; Escopo da alteração; Fora de escopo; Plano de testes; Impactos esperados.",
      "Nenhum critério de aceite informado.",
    ],
    "empty story pre-check lists empty sections first, then no criterion",
  );
  assert.equal(emptyCheck.meta, "2 pendência(s)", "empty story pre-check meta counts 2 issues");

  // Full ordering check with every issue type present simultaneously.
  let story = draft.createInitialStoryDraft();
  story = draft.setStorySection(story, "objetivo", "Entregar relatório");
  story = draft.setStorySection(story, "contexto", "Demanda mensal");
  story = draft.setStorySection(story, "sistemas", "service-a");
  story = draft.setStorySection(story, "escopo", "Nova rota");
  story = draft.setStorySection(story, "fora", "PDF");
  // Leave testes empty, fill impactos
  story = draft.setStorySection(story, "impactos", "Sem migração");
  story = draft.addCriterion(story, ""); // CA-01: empty, no scenario
  story = draft.addCriterion(story, "A tela responde como esperado."); // CA-02: vague, has scenario
  story = draft.addCriterion(story, "Retorna HTTP 200 em até 500 ms."); // CA-03: clear, no scenario
  story = draft.addScenario(story, { criterionId: "CA-02" }); // CT-01: valid
  story = draft.addScenario(story, { criterionId: null }); // CT-02: invalid (null)
  story = draft.addScenario(story, { criterionId: "CA-99" }); // CT-03: invalid (unknown id)

  const check = draft.evaluateStoryPreCheck(story);
  assert.deepEqual(
    check.issues,
    [
      "Seções vazias: Plano de testes.",
      "CA-01 está vazio.",
      "CA-01 não tem cenário de teste.",
      "CA-02 é vago: troque o termo por um resultado observável (um limite, um valor, uma mensagem).",
      "CA-03 não tem cenário de teste.",
      "CT-02 não aponta para um CA válido.",
      "CT-03 não aponta para um CA válido.",
    ],
    "pre-check emits every line in the exact order of rules table H",
  );

  // All six vague patterns, ignoring case (and accents on r[aá]pid / f[aá]cil).
  const vagueCases = [
    "Resposta rápida ao usuário",
    "CARREGAMENTO RAPIDO",
    "RÁPIDO demais",
    "Funciona como esperado",
    "Age COMO ESPERADO em prod",
    "Tratamento adequado de erros",
    "Mensagem ADEQUADA exibida",
    "Salva corretamente no banco",
    "Executa CORRETAMENTE",
    "Fluxo fácil de usar",
    "Acesso FACIL",
    "Botão FÁCIL de achar",
    "Interface intuitiva",
    "MENU INTUITIVO",
  ];
  for (const text of vagueCases) {
    assert.equal(draft.isVagueCriterion(text), true, `flags vague criterion: ${text}`);
  }
  const concreteCases = [
    "Retorna HTTP 200 em menos de 400 ms com payload JSON.",
    "Exibe mensagem 'Campo obrigatório' quando o título estiver vazio.",
    "Exporta no máximo 5.000 linhas com separador vírgula.",
  ];
  for (const text of concreteCases) {
    assert.equal(draft.isVagueCriterion(text), false, `accepts concrete criterion: ${text}`);
  }

  // Clean story produces zero issues.
  let clean = draft.createInitialStoryDraft();
  for (const s of draft.STORY_SECTIONS) {
    clean = draft.setStorySection(clean, s.key, `Conteúdo de ${s.label}`);
  }
  clean = draft.addCriterion(clean, "Retorna HTTP 200 com 10 registros.");
  clean = draft.addScenario(clean, {
    criterionId: "CA-01",
    condition: "10 registros cadastrados",
    action: "Consultar listagem",
    expected: "Retorna 10 registros",
  });
  const cleanCheck = draft.evaluateStoryPreCheck(clean);
  assert.deepEqual(cleanCheck.issues, [], "complete story has zero pre-check issues");
  assert.equal(cleanCheck.meta, "sem pendências", "clean story meta reads sem pendências");
  assert.deepEqual(
    cleanCheck.lines,
    [draft.NO_PRECHECK_ISSUES],
    "clean story displays the no-issues message",
  );
}

// 6. Refinement questions and story copy outputs.
{
  const emptyStory = draft.createInitialStoryDraft();
  const questions = draft.refinementQuestions(emptyStory);
  assert.equal(questions.length, 7, "empty story produces seven refinement questions");

  const descOut = draft.formatStoryDescription(emptyStory);
  const critOut = draft.formatStoryCriteria(emptyStory);
  const fullOut = draft.formatStoryFull(emptyStory);
  assert.equal(fullOut, `${descOut}\n\n${critOut}`, "full story is description + criteria");
  for (const q of questions) {
    assert.equal(descOut.includes(q), false, "description copy never includes refinement questions");
    assert.equal(critOut.includes(q), false, "criteria copy never includes refinement questions");
    assert.equal(fullOut.includes(q), false, "full story copy never includes refinement questions");
  }
}

// 7. Fixed example: fills 6 sections (Plano de testes left empty, as the design does), 2 criteria, 1 scenario; refuses over existing criteria/scenarios.
{
  const res = draft.applyStoryExample(draft.createInitialStoryDraft());
  assert.equal(res.applied, true, "example applies on empty story");
  assert.equal(res.message, "", "successful example has no refusal message");
  for (const s of draft.STORY_SECTIONS) {
    if (s.key === "testes") {
      assert.equal(res.story.sections.testes, "", "example leaves Plano de testes empty");
      continue;
    }
    assert.ok(
      res.story.sections[s.key].trim().length > 0,
      `example fills section ${s.label}`,
    );
  }
  assert.equal(draft.refinementQuestions(res.story).length, 1, "example leaves one empty section to refine");
  assert.equal(res.story.criteria.length, 2, "example adds two criteria");
  assert.equal(res.story.scenarios.length, 1, "example adds one scenario");
  assert.equal(res.story.criteria[0].id, "CA-01", "first example criterion is CA-01");
  assert.equal(res.story.criteria[1].id, "CA-02", "second example criterion is CA-02");
  assert.equal(res.story.scenarios[0].id, "CT-01", "example scenario is CT-01");
  assert.equal(res.story.scenarios[0].criterionId, "CA-01", "example scenario covers CA-01");

  const exCheck = draft.evaluateStoryPreCheck(res.story);
  assert.equal(exCheck.issues.length, 3, "example's pre-check shows exactly three lines");
  assert.equal(exCheck.issues[0], "Seções vazias: Plano de testes.", "example's pre-check names the empty section first");
  assert.ok(exCheck.issues[1].startsWith("CA-02 é vago:"), "then the vague criterion");
  assert.equal(exCheck.issues[2], "CA-02 não tem cenário de teste.", "then the criterion with no scenario");
  assert.ok(
    exCheck.issues.some((line) => line.startsWith("CA-02 é vago:")),
    "example's second criterion is intentionally vague so pre-check has something to show",
  );
  assert.ok(
    exCheck.issues.some((line) => line === "CA-02 não tem cenário de teste."),
    "example's second criterion has no scenario",
  );

  // Refuses when called again over existing criteria & scenarios.
  const second = draft.applyStoryExample(res.story);
  assert.equal(second.applied, false, "example refuses when criteria and scenarios exist");
  assert.deepEqual(second.story, res.story, "refused example leaves story unchanged");
  assert.ok(second.message.length > 0, "refused example returns a message");

  // Refuses when only a criterion exists.
  const onlyCa = draft.addCriterion(draft.createInitialStoryDraft(), "Existente");
  const overCa = draft.applyStoryExample(onlyCa);
  assert.equal(overCa.applied, false, "example refuses over existing criteria");
  assert.deepEqual(overCa.story, onlyCa, "refusal over criteria leaves story unchanged");

  // Refuses when only a scenario exists.
  const onlyCt = draft.addScenario(draft.createInitialStoryDraft(), { condition: "Existente" });
  const overCt = draft.applyStoryExample(onlyCt);
  assert.equal(overCt.applied, false, "example refuses over existing scenarios");
  assert.deepEqual(overCt.story, onlyCt, "refusal over scenarios leaves story unchanged");

  // Respects non-reuse of removed numbers when applying the example after removals.
  let afterRemoval = draft.addCriterion(draft.createInitialStoryDraft(), "Temp");
  afterRemoval = draft.removeCriterion(afterRemoval, "CA-01");
  afterRemoval = draft.addScenario(afterRemoval, { condition: "Temp" });
  afterRemoval = draft.removeScenario(afterRemoval, "CT-01");
  const afterRes = draft.applyStoryExample(afterRemoval);
  assert.equal(afterRes.applied, true, "example applies once existing criteria and scenarios are removed");
  assert.deepEqual(
    afterRes.story.criteria.map((c) => c.id),
    ["CA-02", "CA-03"],
    "example continues monotonic CA numbering after prior removal",
  );
  assert.equal(afterRes.story.scenarios[0].id, "CT-02", "example continues monotonic CT numbering");
  assert.equal(
    afterRes.story.scenarios[0].criterionId,
    "CA-02",
    "example scenario links to the first newly added criterion",
  );
}

console.log("PASS work-draft: title suggestion, sprint confirmation, previews, numbering, pre-check, example");
