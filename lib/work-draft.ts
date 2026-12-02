export const DRAFT_KINDS = ["Tarefa", "Bug", "História"] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];

export const BUG_ENVIRONMENTS = ["PROD", "HOM", "Pendente"] as const;
export type BugEnvironment = (typeof BUG_ENVIRONMENTS)[number];

export const CONTEXT_KEYS = ["Squad", "Sprint", "Oferta", "Prioridade", "Wave"] as const;
export type ContextKey = (typeof CONTEXT_KEYS)[number];

export const CONTEXT_STATUSES = [
  "Pendente",
  "Sugerido",
  "Confirmado no rascunho",
  "Não aplicável",
] as const;
export type ContextStatus = (typeof CONTEXT_STATUSES)[number];

export const LOCAL_CONFIRMATION_NOTE =
  "Confirmações locais; nomes não são IDs validados e não conferem permissão de escrita.";

export const TASK_TITLE_MAX_CODE_POINTS = 100;
export const TASK_TITLE_CUT_CODE_POINTS = 99;

export const NO_PRECHECK_ISSUES =
  "Nenhuma pendência encontrada nesta pré-checagem textual.";
export const NO_REFINEMENT_QUESTIONS = "Nenhuma pergunta sugerida.";
export const EXAMPLE_REFUSED_MESSAGE =
  "Remova os critérios e cenários existentes antes de aplicar o modelo.";

export interface TaskDraft {
  desc: string;
  title: string;
  titleEdited: boolean;
  result: string;
}

export interface BugDraft {
  title: string;
  env: BugEnvironment;
  pre: string;
  steps: string;
  seen: string;
  expected: string;
  freq: string;
  impact: string;
  evidence: string;
  regression: string;
}

export interface ContextRow {
  key: ContextKey;
  value: string;
  status: ContextStatus;
}

export type StorySectionKey =
  | "objetivo"
  | "contexto"
  | "sistemas"
  | "escopo"
  | "fora"
  | "testes"
  | "impactos";

export interface StorySectionSpec {
  key: StorySectionKey;
  label: string;
  question: string;
  placeholder?: string;
}

export const STORY_SECTIONS: readonly StorySectionSpec[] = [
  {
    key: "objetivo",
    label: "Objetivo da demanda",
    question: "Qual resultado concreto esta demanda deve entregar?",
  },
  {
    key: "contexto",
    label: "Contexto de negócio",
    question: "O que motivou a demanda e quem é impactado?",
  },
  {
    key: "sistemas",
    label: "Sistemas/Componentes envolvidos",
    question:
      "Quais sistemas, componentes ou integrações participam da mudança e qual é o papel de cada um?",
  },
  {
    key: "escopo",
    label: "Escopo da alteração",
    question: "Quais funcionalidades ou fluxos mudam e de que forma?",
  },
  {
    key: "fora",
    label: "Fora de escopo",
    question: "Quais funcionalidades ou casos ficam explicitamente fora desta entrega?",
  },
  {
    key: "testes",
    label: "Plano de testes",
    question: "Quais cenários devem ser testados e qual resultado é esperado em cada um?",
    placeholder: "Notas adicionais; cadastre os CT em Cenários do Plano de testes.",
  },
  {
    key: "impactos",
    label: "Impactos esperados",
    question: "Que efeitos são esperados para usuários, dados ou operação após a mudança?",
  },
] as const;

export type StorySections = Record<StorySectionKey, string>;

export interface AcceptanceCriterion {
  number: number;
  id: string;
  text: string;
}

export interface TestScenario {
  number: number;
  id: string;
  criterionId: string | null;
  condition: string;
  action: string;
  expected: string;
}

export interface StoryDraft {
  sections: StorySections;
  criteria: AcceptanceCriterion[];
  scenarios: TestScenario[];
  nextCriterionNumber: number;
  nextScenarioNumber: number;
}

export interface StoryPreCheck {
  issues: string[];
  lines: string[];
  meta: string;
}

export interface StoryExampleResult {
  applied: boolean;
  story: StoryDraft;
  message: string;
}

export const STORY_EXAMPLE_SECTIONS: Readonly<StorySections> = Object.freeze({
  objetivo: "Permitir exportar em CSV a lista filtrada de registros.",
  contexto: "A squad copia a lista à mão para planilhas toda semana.",
  sistemas: "service-a (API de listagem); front-end do painel.",
  escopo: 'Botão "Exportar CSV" na lista; respeita o filtro ativo.',
  fora: "Exportação em XLSX; agendamento de exportações.",
  // Left empty on purpose, as the design does: the example then shows all three kinds of
  // pre-check line (an empty section, a vague criterion, a criterion with no scenario).
  testes: "",
  impactos: "Menos trabalho manual; sem impacto em dados existentes.",
});

export const STORY_EXAMPLE_CRITERIA: readonly string[] = Object.freeze([
  "O arquivo baixado contém apenas as linhas visíveis com o filtro ativo.",
  "A exportação é rápida.",
]);

export const STORY_EXAMPLE_SCENARIO = Object.freeze({
  condition: 'Lista com o filtro "service-a" aplicado',
  action: 'Clicar em "Exportar CSV"',
  expected: "CSV com as mesmas linhas e colunas da lista filtrada",
});

// Matches the six vague patterns from rules table H, ignoring case.
export const VAGUE_CRITERION_RE =
  /(r[aá]pid|como esperado|adequad|corretamente|f[aá]cil|intuitiv)/i;

const BUG_TEXT_FIELDS: readonly { label: string; key: keyof Omit<BugDraft, "title" | "env"> }[] = [
  { label: "Precondições", key: "pre" },
  { label: "Passos para reproduzir", key: "steps" },
  { label: "Resultado observado", key: "seen" },
  { label: "Resultado esperado", key: "expected" },
  { label: "Frequência", key: "freq" },
  { label: "Impacto", key: "impact" },
  { label: "Evidência", key: "evidence" },
  { label: "Regressão", key: "regression" },
];

export function createInitialTaskDraft(): TaskDraft {
  return { desc: "", title: "", titleEdited: false, result: "" };
}

export function createInitialBugDraft(): BugDraft {
  return {
    title: "",
    env: "Pendente",
    pre: "",
    steps: "",
    seen: "",
    expected: "",
    freq: "",
    impact: "",
    evidence: "",
    regression: "",
  };
}

export function createInitialContextRows(): ContextRow[] {
  return CONTEXT_KEYS.map((key) => ({ key, value: "", status: "Pendente" }));
}

export function createInitialStoryDraft(): StoryDraft {
  return {
    sections: {
      objetivo: "",
      contexto: "",
      sistemas: "",
      escopo: "",
      fora: "",
      testes: "",
      impactos: "",
    },
    criteria: [],
    scenarios: [],
    nextCriterionNumber: 1,
    nextScenarioNumber: 1,
  };
}

/**
 * First non-empty line of the task description, counted in Unicode code points,
 * cut to 99 code points plus an ellipsis when it passes 100.
 */
export function suggestTaskTitle(desc: string): string {
  const first = desc.split(/\r?\n/).find((line) => line.trim().length > 0);
  if (!first) return "";
  const trimmed = first.trim();
  const codePoints = Array.from(trimmed);
  if (codePoints.length <= TASK_TITLE_MAX_CODE_POINTS) return trimmed;
  return `${codePoints.slice(0, TASK_TITLE_CUT_CODE_POINTS).join("")}…`;
}

export function resolveTaskTitle(task: TaskDraft): string {
  return task.titleEdited ? task.title : suggestTaskTitle(task.desc);
}

export function editTaskDescription(task: TaskDraft, desc: string): TaskDraft {
  return { ...task, desc };
}

/** First manual edit permanently stops title suggestion for the page's life. */
export function editTaskTitle(task: TaskDraft, title: string): TaskDraft {
  return { ...task, title, titleEdited: true };
}

export function editTaskResult(task: TaskDraft, result: string): TaskDraft {
  return { ...task, result };
}

export function sprintCandidates(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function canConfirmContextRow(row: Pick<ContextRow, "key" | "value">): boolean {
  return row.key !== "Sprint" || sprintCandidates(row.value).length <= 1;
}

export function normalizeContextRow(row: ContextRow): ContextRow {
  if (!canConfirmContextRow(row) && row.status === "Confirmado no rascunho") {
    return { ...row, status: "Sugerido" };
  }
  return row;
}

export function setContextRowValue(
  rows: readonly ContextRow[],
  key: ContextKey,
  value: string,
): ContextRow[] {
  return rows.map((row) =>
    row.key === key ? normalizeContextRow({ ...row, value }) : row,
  );
}

export function setContextRowStatus(
  rows: readonly ContextRow[],
  key: ContextKey,
  status: ContextStatus,
): ContextRow[] {
  return rows.map((row) => {
    if (row.key !== key) return row;
    if (status === "Confirmado no rascunho" && !canConfirmContextRow(row)) {
      return normalizeContextRow(row);
    }
    return normalizeContextRow({ ...row, status });
  });
}

function pendingValue(value: string): string {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : "Pendente";
}

export function formatContextLines(rows: readonly ContextRow[]): string {
  return rows
    .map((raw) => {
      const row = normalizeContextRow(raw);
      const parts = sprintCandidates(row.value);
      if (parts.length === 0) return `${row.key}: ${row.status}`;
      return `${row.key}: ${parts.join(" | ")} (${row.status})`;
    })
    .join("\n");
}

export function formatTaskPreview(task: TaskDraft, context: readonly ContextRow[]): string {
  const title = resolveTaskTitle(task);
  return [
    "Rascunho local de tarefa (rm_task)",
    LOCAL_CONFIRMATION_NOTE,
    "",
    `Título: ${pendingValue(title)}`,
    "",
    `Descrição:\n${pendingValue(task.desc)}`,
    "",
    `Resultado esperado:\n${pendingValue(task.result)}`,
    "",
    formatContextLines(context),
  ].join("\n");
}

export function formatBugPreview(bug: BugDraft, context: readonly ContextRow[]): string {
  const body = BUG_TEXT_FIELDS.map(
    ({ label, key }) => `${label}:\n${pendingValue(bug[key])}`,
  ).join("\n\n");
  return [
    "Rascunho local de bug (rm_bug)",
    LOCAL_CONFIRMATION_NOTE,
    "",
    `Título: ${pendingValue(bug.title)}`,
    `Ambiente: ${bug.env}`,
    "",
    body,
    "",
    formatContextLines(context),
  ].join("\n");
}

export function formatDraftCode(prefix: "CA" | "CT", num: number): string {
  return `${prefix}-${String(num).padStart(2, "0")}`;
}

export function setStorySection(
  story: StoryDraft,
  key: StorySectionKey,
  value: string,
): StoryDraft {
  return {
    ...story,
    sections: { ...story.sections, [key]: value },
  };
}

export function addCriterion(story: StoryDraft, text = ""): StoryDraft {
  const number = story.nextCriterionNumber;
  const item: AcceptanceCriterion = {
    number,
    id: formatDraftCode("CA", number),
    text,
  };
  return {
    ...story,
    criteria: [...story.criteria, item],
    nextCriterionNumber: number + 1,
  };
}

export function updateCriterion(story: StoryDraft, id: string, text: string): StoryDraft {
  return {
    ...story,
    criteria: story.criteria.map((c) => (c.id === id ? { ...c, text } : c)),
  };
}

export function removeCriterion(story: StoryDraft, id: string): StoryDraft {
  return {
    ...story,
    criteria: story.criteria.filter((c) => c.id !== id),
    scenarios: story.scenarios.map((s) =>
      s.criterionId === id ? { ...s, criterionId: null } : s,
    ),
  };
}

export function addScenario(
  story: StoryDraft,
  initial?: Partial<Pick<TestScenario, "criterionId" | "condition" | "action" | "expected">>,
): StoryDraft {
  const number = story.nextScenarioNumber;
  const criterionId =
    initial?.criterionId !== undefined ? initial.criterionId : (story.criteria[0]?.id ?? null);
  const item: TestScenario = {
    number,
    id: formatDraftCode("CT", number),
    criterionId,
    condition: initial?.condition ?? "",
    action: initial?.action ?? "",
    expected: initial?.expected ?? "",
  };
  return {
    ...story,
    scenarios: [...story.scenarios, item],
    nextScenarioNumber: number + 1,
  };
}

export function updateScenario(
  story: StoryDraft,
  id: string,
  patch: Partial<Pick<TestScenario, "criterionId" | "condition" | "action" | "expected">>,
): StoryDraft {
  return {
    ...story,
    scenarios: story.scenarios.map((s) => (s.id === id ? { ...s, ...patch } : s)),
  };
}

export function removeScenario(story: StoryDraft, id: string): StoryDraft {
  return {
    ...story,
    scenarios: story.scenarios.filter((s) => s.id !== id),
  };
}

export function isVagueCriterion(text: string): boolean {
  return VAGUE_CRITERION_RE.test(text);
}

/**
 * Text-only pre-check in the exact order of rules table H:
 * 1. empty sections
 * 2. no criterion at all
 * 3. per criterion: empty or vague, then no scenario
 * 4. per scenario: points at no valid criterion
 */
export function evaluateStoryPreCheck(story: StoryDraft): StoryPreCheck {
  const issues: string[] = [];
  const emptySections = STORY_SECTIONS.filter(
    (section) => story.sections[section.key].trim().length === 0,
  ).map((section) => section.label);
  if (emptySections.length > 0) {
    issues.push(`Seções vazias: ${emptySections.join("; ")}.`);
  }
  if (story.criteria.length === 0) {
    issues.push("Nenhum critério de aceite informado.");
  }
  const validCriterionIds = new Set(story.criteria.map((c) => c.id));
  for (const criterion of story.criteria) {
    if (criterion.text.trim().length === 0) {
      issues.push(`${criterion.id} está vazio.`);
    } else if (isVagueCriterion(criterion.text)) {
      issues.push(
        `${criterion.id} é vago: troque o termo por um resultado observável (um limite, um valor, uma mensagem).`,
      );
    }
    const covered = story.scenarios.some((scenario) => scenario.criterionId === criterion.id);
    if (!covered) {
      issues.push(`${criterion.id} não tem cenário de teste.`);
    }
  }
  for (const scenario of story.scenarios) {
    if (!scenario.criterionId || !validCriterionIds.has(scenario.criterionId)) {
      issues.push(`${scenario.id} não aponta para um CA válido.`);
    }
  }
  return {
    issues,
    lines: issues.length > 0 ? issues : [NO_PRECHECK_ISSUES],
    meta: issues.length > 0 ? `${issues.length} pendência(s)` : "sem pendências",
  };
}

export function refinementQuestions(story: StoryDraft): string[] {
  return STORY_SECTIONS.filter(
    (section) => story.sections[section.key].trim().length === 0,
  ).map((section) => section.question);
}

export function formatStoryDescription(story: StoryDraft): string {
  return STORY_SECTIONS.map(
    (section) => `${section.label}:\n${pendingValue(story.sections[section.key])}`,
  ).join("\n\n");
}

export function formatStoryCriteria(story: StoryDraft): string {
  const validCriterionIds = new Set(story.criteria.map((c) => c.id));
  const criteriaText =
    story.criteria.length > 0
      ? story.criteria.map((c) => `${c.id}: ${pendingValue(c.text)}`).join("\n")
      : "Pendente";
  const scenariosText =
    story.scenarios.length > 0
      ? story.scenarios
          .map((s) => {
            const target =
              s.criterionId && validCriterionIds.has(s.criterionId) ? s.criterionId : "sem CA";
            return [
              `${s.id} (${target})`,
              `  Condição: ${pendingValue(s.condition)}`,
              `  Ação: ${pendingValue(s.action)}`,
              `  Resultado esperado: ${pendingValue(s.expected)}`,
            ].join("\n");
          })
          .join("\n")
      : "Pendente";
  return `Critérios de aceite:\n${criteriaText}\n\nCenários do Plano de testes:\n${scenariosText}`;
}

export function formatStoryFull(story: StoryDraft): string {
  return `${formatStoryDescription(story)}\n\n${formatStoryCriteria(story)}`;
}

/**
 * Fixed local template: fills all seven sections, adds two criteria (the second
 * intentionally vague) and one scenario. Refuses to add over existing criteria
 * or scenarios.
 */
export function applyStoryExample(story: StoryDraft): StoryExampleResult {
  if (story.criteria.length > 0 || story.scenarios.length > 0) {
    return { applied: false, story, message: EXAMPLE_REFUSED_MESSAGE };
  }
  let next: StoryDraft = {
    ...story,
    sections: { ...STORY_EXAMPLE_SECTIONS },
  };
  for (const text of STORY_EXAMPLE_CRITERIA) {
    next = addCriterion(next, text);
  }
  const firstCriterionId = next.criteria[0]?.id ?? null;
  next = addScenario(next, {
    criterionId: firstCriterionId,
    condition: STORY_EXAMPLE_SCENARIO.condition,
    action: STORY_EXAMPLE_SCENARIO.action,
    expected: STORY_EXAMPLE_SCENARIO.expected,
  });
  return { applied: true, story: next, message: "" };
}
