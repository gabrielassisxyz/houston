// Pure tests for lib/work-filter.ts: the text filter of Rules table B (one
// case per row) and the incident type of Rules table C (one case per type),
// plus the incident list's chip counts, which apply the filter and never the
// chip. Run with: node scripts/test-work-filter.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);

function makeLoader(external) {
  const moduleCache = new Map();
  function load(name) {
    if (moduleCache.has(name)) return moduleCache.get(name);
    const exports = {};
    moduleCache.set(name, exports);
    const source = fs.readFileSync(new URL(`../lib/${name}.ts`, import.meta.url), "utf8");
    const code = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    const wrapper = vm.runInThisContext(`(function (exports, require) {\n${code}\n})`, {
      filename: `lib/${name}.ts`,
    });
    wrapper(exports, (id) => (id.startsWith("./") ? load(id.slice(2)) : external(id)));
    return exports;
  }
  return load;
}

const load = makeLoader((id) => require(id));
const {
  INCIDENT_CHIPS,
  approvalSearchFields,
  changeSearchFields,
  filterRecords,
  incidentSearchFields,
  incidentTypeLabel,
  incidentTypeOf,
  normalizeFilter,
  observabilitySearchFields,
  parseIncidentChip,
  ritmSearchFields,
  screenHasFilter,
  trackerSearchFields,
  viewIncidents,
} = load("work-filter");
const { buildSearchText } = load("work-summary");

const keys = (rows) => rows.map((row) => row.key);
const plain = (value) => JSON.parse(JSON.stringify(value));

// --- Normalisation: trimmed, accents stripped, lowercased ---
assert.equal(normalizeFilter("  Monitoração  "), "monitoracao", "trimmed, accents stripped, lowercased");
assert.equal(normalizeFilter(""), "", "empty stays empty");
assert.equal(normalizeFilter(undefined), "", "no filter is empty");
assert.equal(normalizeFilter("NEGÓCIO"), "negocio", "upper case with an accent");

// --- Table C: business, monitoring, anything else or absent ---
assert.equal(incidentTypeOf("business"), "business", "table C: business");
assert.equal(incidentTypeLabel("business"), "Negócio", "table C: business is Negócio");
assert.equal(incidentTypeOf("monitoring"), "monitoring", "table C: monitoring");
assert.equal(incidentTypeLabel("monitoring"), "Monitoração", "table C: monitoring is Monitoração");
assert.equal(incidentTypeLabel("security"), "Outros", "table C: another value is Outros");
assert.equal(incidentTypeLabel(undefined), "Outros", "table C: an absent type is Outros");
assert.equal(incidentTypeLabel(""), "Outros", "table C: an empty type is Outros");
assert.equal(incidentTypeLabel("Business"), "Outros", "table C: the value is matched exactly");
assert.deepEqual(plain(INCIDENT_CHIPS.map((c) => c.label)), ["Todos", "Negócio", "Monitoração", "Outros"], "the four chips");

// --- ?type= reads: an unknown value is Todos ---
assert.equal(parseIncidentChip("business"), "business");
assert.equal(parseIncidentChip("monitoring"), "monitoring");
assert.equal(parseIncidentChip("other"), "other");
assert.equal(parseIncidentChip(null), "all", "no ?type= is Todos");
assert.equal(parseIncidentChip("bogus"), "all", "an unknown ?type= is Todos");
assert.equal(parseIncidentChip("Negócio"), "all", "a label is not a chip id");

// --- Table B, Incidentes ---
const searchText = buildSearchText({
  description: "Falha intermitente na consulta",
  classification: [{ label: "Categoria", value: "Categoria de exemplo", sub: "Subcategoria X" }],
  opening: [{ label: "Canal", value: "Portal" }],
  attributes: [{ label: "Serviço", value: "service-z", sub: "Primário" }],
  notes: [{ kind: "work", author: "Pessoa A", at: "x", body: "texto da nota" }],
});
const incidents = [
  {
    key: "k1", number: "INC00000001", title: "Serviço A: lentidão", state: "Em andamento", link: null,
    type: "business", service: "service-a", priority: "P3 (Moderada)", assignee: "Pessoa B",
    opened_at: "18/11/2026 22:47:10", updated_at: "19/11/2026 08:00:00", searchText,
  },
  {
    key: "k2", number: "INC00000002", title: "Alarme de infraestrutura", state: "Em espera", link: null,
    type: "monitoring", priority: "P4 (Baixa)", assignee: "Pessoa A", searchText: "",
  },
  {
    key: "k3", number: "INC00000003", title: "Sem tipo", state: "Novo", link: null,
    type: "security", searchText: "",
  },
  { key: "k4", number: "INC00000004", title: "Tipo ausente", state: "Novo", link: null, searchText: "" },
];
const incidentCase = (query) => keys(filterRecords(incidents, query, incidentSearchFields));
assert.deepEqual(incidentCase(""), ["k1", "k2", "k3", "k4"], "Incidentes: an empty filter keeps every row in snapshot order");
assert.deepEqual(incidentCase("inc00000002"), ["k2"], "Incidentes: number");
assert.deepEqual(incidentCase("negocio"), ["k1"], "Incidentes: type, as the list shows it");
assert.deepEqual(incidentCase("outros"), ["k3", "k4"], "Incidentes: Outros matches an unknown and an absent type");
assert.deepEqual(incidentCase("LENTIDÃO"), ["k1"], "Incidentes: title, accents and case ignored");
assert.deepEqual(incidentCase("service-a"), ["k1"], "Incidentes: service");
assert.deepEqual(incidentCase("em espera"), ["k2"], "Incidentes: state");
assert.deepEqual(incidentCase("p4 (baixa)"), ["k2"], "Incidentes: priority");
assert.deepEqual(incidentCase("pessoa b"), ["k1"], "Incidentes: assignee");
assert.deepEqual(incidentCase("intermitente"), ["k1"], "Incidentes: description, through searchText");
assert.deepEqual(incidentCase("categoria de exemplo"), ["k1"], "Incidentes: classification value, through searchText");
assert.deepEqual(incidentCase("subcategoria x"), ["k1"], "Incidentes: a pair's sub, through searchText");
assert.deepEqual(incidentCase("portal"), ["k1"], "Incidentes: opening value, through searchText");
assert.deepEqual(incidentCase("primario"), [], "Incidentes: attributes are never searched");
assert.deepEqual(incidentCase("texto da nota"), [], "Incidentes: notes are never searched");
assert.deepEqual(incidentCase("22:47"), [], "Incidentes: the dates are not among the searched fields");
assert.deepEqual(incidentCase("inc0000000"), ["k1", "k2", "k3", "k4"], "Incidentes: matches keep the snapshot order, unranked");

// --- Chip counts apply the filter and not the chip ---
{
  const all = viewIncidents(incidents, "", "monitoring");
  assert.deepEqual(keys(all.rows), ["k2"], "the chip narrows the rows");
  assert.deepEqual(plain(all.counts), { all: 4, business: 1, monitoring: 1, other: 2 }, "counts ignore the chip");
  const filtered = viewIncidents(incidents, "novo", "business");
  assert.deepEqual(keys(filtered.rows), [], "a chip with no match under the filter");
  assert.deepEqual(plain(filtered.counts), { all: 2, business: 0, monitoring: 0, other: 2 }, "counts apply the filter");
  assert.equal(filtered.filtered, 2, "records that pass the filter, whatever the chip");
  const other = viewIncidents(incidents, "", "other");
  assert.deepEqual(keys(other.rows), ["k3", "k4"], "Outros holds an unknown and an absent type");
}

// --- Table B, Aprovações, CHGs and the tracker panels: every displayed cell and its second line ---
{
  const approvals = [
    {
      key: "a1", number: "RITM00000001", record_type: "Item solicitado", title: "Oferta de exemplo",
      reference: "Referência: RITM00000001", state: "Requisitado", priority: "P3", assignee: "Pessoa C",
      opened_at: "18/11/2026 10:00:00", updated_at: "18/11/2026 11:00:00", link: null,
    },
    { key: "a2", number: "CHG00000009", record_type: "Mudança", title: "Outra", state: "Aprovado", link: null },
  ];
  const approvalCase = (query) => keys(filterRecords(approvals, query, approvalSearchFields));
  assert.deepEqual(approvalCase("item solicitado"), ["a1"], "Aprovações: type, the number's second line");
  assert.deepEqual(approvalCase("referencia: ritm"), ["a1"], "Aprovações: reference, the description's second line");
  assert.deepEqual(approvalCase("pessoa c"), ["a1"], "Aprovações: assignee");
  assert.deepEqual(approvalCase("18/11/2026 11:00"), ["a1"], "Aprovações: a displayed date");
  assert.deepEqual(approvalCase("aprovado"), ["a2"], "Aprovações: state");

  const changes = [
    {
      key: "c1", number: "CHG00000001", title: "Atualização do serviço B", state: "Agendada", priority: "3 - Moderada",
      assignee: "Pessoa B", window_start: "20/11/2026 22:00", window_end: "21/11/2026 02:00",
      updated_at: "18/11/2026 16:20:11", link: null, service: "service-hidden",
    },
  ];
  const changeCase = (query) => keys(filterRecords(changes, query, changeSearchFields));
  assert.deepEqual(changeCase("21/11/2026 02:00"), ["c1"], "CHGs: the window's end, the second line");
  assert.deepEqual(changeCase("agendada"), ["c1"], "CHGs: state");
  assert.deepEqual(changeCase("service-hidden"), [], "CHGs: a field no column shows is not searched");

  const stories = [
    {
      key: "s1", number: "STRY00000001", title: "História de exemplo", state: "Em progresso", sprint: "Sprint 42",
      priority: "Alta", quality: "Pronta", updated_at: "18/11/2026", link: null,
    },
  ];
  const storyCase = (query, extra) =>
    keys(filterRecords(stories, query, (record) => trackerSearchFields(record, extra)));
  assert.deepEqual(storyCase("historia de exemplo"), ["s1"], "tracker: title");
  assert.deepEqual(storyCase("sprint 42"), [], "tracker: sprint is never searched");
  assert.deepEqual(storyCase("pronta"), [], "tracker: quality is never searched");
  assert.deepEqual(storyCase("chg00000001", ["CHG00000001"]), ["s1"], "tracker: what the screen shows as Relacionados");

  const ritms = [
    { key: "r1", number: "RITM00000002", title: "x", catalog_item: "Acesso a repositório", state: "Aberta", link: null },
  ];
  assert.deepEqual(keys(filterRecords(ritms, "acesso a repositorio", ritmSearchFields)), ["r1"], "RITMs: catalog item");
}

// --- Table B, Observabilidade: the service name only ---
{
  const services = [
    { key: "service-a", service: "service-a", note: "latencia alta" },
    { key: "service-b", service: "service-b", note: "service-a" },
  ];
  assert.deepEqual(keys(filterRecords(services, "service-a", observabilitySearchFields)), ["service-a"], "Observabilidade: service name");
  assert.deepEqual(keys(filterRecords(services, "latencia", observabilitySearchFields)), [], "Observabilidade: nothing but the name");
}

// --- Table B, the screens with no filter box ---
for (const screen of ["incidents", "approvals", "changes", "tracker", "observability"]) {
  assert.equal(screenHasFilter(screen), true, `${screen} has a filter box`);
}
for (const screen of ["pipeline", "daily_load", "draft", "home", "overnight"]) {
  assert.equal(screenHasFilter(screen), false, `${screen} has no filter box`);
}

console.log("PASS work-filter: table B (every row), table C (every type), ?type= reading, chip counts apply the filter and not the chip");
