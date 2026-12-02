// Rules table F, Carga diária: lib/work-load.ts, pure, without a build.
//
// Pure half: each of the five day statuses and its verdict, the sentence under
// it for ok and late only, the five facts, the durations, a load that crosses
// midnight, a start after 10:00, a missing end, a summary dated yesterday read
// just after midnight, the track and the dispatch sentence. The process runs in
// Asia/Tokyo, so a time read in the machine's zone instead of São Paulo fails.
//
// Server half, under SCOTTY_TEST_URL: workRenewCommand on its way from the
// config route to the capabilities answer. It writes through the config route,
// so the server is launched without SCOTTY_READ_ONLY:
//
//   node scripts/test-work-load.mjs
//   SCOTTY_TEST_TMP=/tmp/sct-j scripts/with-server.sh 3239 node scripts/test-work-load.mjs
process.env.TZ = "Asia/Tokyo";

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
    const wrapper = vm.runInThisContext(`(function (exports, require) {\n${code}\n})`, { filename: `lib/${name}.ts` });
    wrapper(exports, (id) => (id.startsWith("./") ? load(id.slice(2)) : external(id)));
    return exports;
  }
  return load;
}

const load = makeLoader((id) => require(id));
const {
  LOAD_TIME_ZONE,
  LOAD_VERDICTS,
  LOAD_TRACK_MARKS,
  describeDispatchExpected,
  describeLoadDay,
  describeLoadSummary,
  formatLoadDate,
  formatLoadDuration,
  formatLoadTime,
  isLoadBeforeToday,
  loadTrackBar,
} = load("work-load");
const { DAY_STATUSES } = load("snapshot-sources");

const DASH = "—";
const NOW = new Date("2026-11-19T09:13:00-03:00");

function summary(overrides = {}) {
  return {
    date: "2026-11-19",
    day_status: "ok",
    started_at: "2026-11-19T04:15:00-03:00",
    finished_at: "2026-11-19T05:05:00-03:00",
    state: "SUCCEEDED",
    failures: 0,
    failures_since: "2026-11-15",
    ...overrides,
  };
}

function without(object, key) {
  const copy = { ...object };
  delete copy[key];
  return copy;
}

const facts = (view) => Object.fromEntries(view.facts.map((fact) => [fact.key, { label: fact.label, value: fact.value, sub: fact.sub }]));

// --- The zone is named, not taken from the machine ---
assert.equal(LOAD_TIME_ZONE, "America/Sao_Paulo", "the module names America/Sao_Paulo");
assert.equal(new Date("2026-11-19T07:25:00Z").getHours(), 16, "this process runs in Asia/Tokyo");
assert.equal(formatLoadTime("2026-11-19T07:25:00Z", "2026-11-19"), "04:25", "a UTC instant reads in São Paulo, not in the process zone");

// --- Each day status: its verdict, and the sentence for ok and late only ---
const EXPECTED_VERDICTS = {
  ok: "Rodou no horário",
  late: "Rodou atrasada",
  not_run: "Não rodou",
  failed: "Falhou",
  not_expected: "Sem carga esperada",
};
assert.deepEqual([...DAY_STATUSES].sort(), Object.keys(EXPECTED_VERDICTS).sort(), "the reader's five day statuses are table F's");
assert.deepEqual({ ...LOAD_VERDICTS }, EXPECTED_VERDICTS, "every verdict is table F's wording");
for (const status of DAY_STATUSES) {
  const view = describeLoadSummary(summary({ day_status: status }), NOW);
  assert.equal(view.verdict, EXPECTED_VERDICTS[status], `${status}: verdict`);
  assert.equal(view.dayStatus, status, `${status}: the status is the collector's, kept as it came`);
  if (status === "ok" || status === "late") {
    assert.ok(typeof view.sentence === "string" && view.sentence.length > 0, `${status}: a sentence under the verdict`);
  } else {
    assert.equal(view.sentence, null, `${status}: the verdict alone, no sentence`);
  }
}

// The two sentences, as the prototype builds them from the times.
assert.equal(
  describeLoadSummary(summary(), NOW).sentence,
  "Começou às 04:15 e terminou às 05:05, dentro da janela esperada.",
  "ok sentence",
);
assert.equal(
  describeLoadSummary(
    summary({ date: "2026-11-18", day_status: "late", started_at: "2026-11-18T07:25:00-03:00", finished_at: "2026-11-18T08:11:37-03:00" }),
    NOW,
  ).sentence,
  "Começou às 07:25. O início era esperado até 05:00; terminou às 08:11, antes do limite de 09:00.",
  "late sentence, the prototype's own",
);
assert.equal(
  describeLoadSummary(summary({ day_status: "late", started_at: "2026-11-19T04:40:00-03:00", finished_at: "2026-11-19T09:40:00-03:00" }), NOW).sentence,
  "Começou às 04:40. O início era esperado até 05:00; terminou às 09:40, depois do limite de 09:00.",
  "late sentence with an end after the limit",
);
// The status is never recomputed from the times: a late start under ok stays ok.
assert.equal(
  describeLoadSummary(summary({ started_at: "2026-11-19T07:25:00-03:00", finished_at: "2026-11-19T08:11:00-03:00" }), NOW).verdict,
  "Rodou no horário",
  "the verdict follows day_status, never the times",
);

// --- The five facts ---
assert.deepEqual(
  facts(describeLoadSummary(summary(), NOW)),
  {
    start: { label: "Início", value: "04:15", sub: "esperado até 05:00" },
    end: { label: "Fim", value: "05:05", sub: "esperado até 09:00" },
    duration: { label: "Duração", value: "50 min 0 s", sub: null },
    state: { label: "Estado do Glue", value: "SUCCEEDED", sub: null },
    failures: { label: "Falhas da SFN", value: "0", sub: "desde 15/11/2026" },
  },
  "the five facts of the sample day",
);
{
  const bare = facts(describeLoadSummary({ date: "2026-11-19", day_status: "not_run" }, NOW));
  assert.deepEqual(
    Object.fromEntries(Object.entries(bare).map(([key, fact]) => [key, fact.value])),
    { start: DASH, end: DASH, duration: DASH, state: DASH, failures: DASH },
    "every missing value is a dash",
  );
  assert.equal(bare.failures.sub, null, "no failures_since, no 'desde' line");
  assert.equal(bare.start.sub, "esperado até 05:00", "the start limit is named even with no start");
}
assert.equal(
  describeLoadSummary(summary({ failures: 3, failures_since: "2026-11-17" }), NOW).facts.find((f) => f.key === "failures").sub,
  "desde 17/11/2026",
  "failures_since under the failures",
);

// --- Durations ---
const at = (seconds) => new Date(Date.parse("2026-11-19T03:00:00-03:00") + seconds * 1000).toISOString();
const START = at(0);
assert.equal(formatLoadDuration(START, at(0)), "0 s", "zero seconds");
assert.equal(formatLoadDuration(START, at(45)), "45 s", "under a minute");
assert.equal(formatLoadDuration(START, at(59.9)), "59 s", "a fraction of a second is cut");
assert.equal(formatLoadDuration(START, at(60)), "1 min 0 s", "a minute");
assert.equal(formatLoadDuration(START, at(44 * 60 + 52)), "44 min 52 s", "the prototype's duration");
assert.equal(formatLoadDuration(START, at(3599)), "59 min 59 s", "just under an hour");
assert.equal(formatLoadDuration(START, at(3600)), "1 h 0 min", "an hour");
assert.equal(formatLoadDuration(START, at(3900 + 59)), "1 h 5 min", "over an hour drops the seconds");
assert.equal(formatLoadDuration(at(60), START), DASH, "an end before the start is a dash");
assert.equal(formatLoadDuration(START, undefined), DASH, "a missing end is a dash");
assert.equal(formatLoadDuration(undefined, START), DASH, "a missing start is a dash");
assert.equal(formatLoadDuration("not a time", START), DASH, "an unreadable start is a dash");

// --- A load that crosses midnight ---
{
  const crossing = summary({ day_status: "late", started_at: "2026-11-19T23:50:00-03:00", finished_at: "2026-11-20T00:41:30-03:00" });
  const view = describeLoadSummary(crossing, NOW);
  const f = facts(view);
  assert.equal(f.start.value, "23:50", "a start on the load's own day has no date");
  assert.equal(f.end.value, "00:41 de 20/11/2026", "an end on another day adds its date");
  assert.equal(f.duration.value, "51 min 30 s", "the duration runs across midnight");
  assert.equal(
    view.sentence,
    "Começou às 23:50. O início era esperado até 05:00; terminou às 00:41 de 20/11/2026, depois do limite de 09:00.",
    "an end on the next day is after the limit",
  );
  const row = describeLoadDay({ date: crossing.date, started_at: crossing.started_at, finished_at: crossing.finished_at, state: "SUCCEEDED" });
  assert.equal(row.end, "00:41 de 20/11/2026", "the table's end adds its date too");
  assert.equal(row.bar.visible, false, "a load from 23:50 has nothing on the 00:00 to 10:00 track");
  assert.equal(row.afterLimit, true, "a start at 23:50 is after 05:00");

  // The same evening written in UTC: the UTC date is already the next day.
  assert.equal(formatLoadTime("2026-11-20T02:50:00Z", "2026-11-19"), "23:50", "23:50 in São Paulo is still the load's day");

  // A load that began the evening before its date runs from 00:00 on the track.
  const early = describeLoadDay({ date: "2026-11-19", started_at: "2026-11-18T23:40:00-03:00", finished_at: "2026-11-19T00:30:00-03:00" });
  assert.equal(early.start, "23:40 de 18/11/2026", "a start on the day before adds its date");
  assert.equal(early.end, "00:30", "an end on the load's day has no date");
  assert.equal(early.duration, "50 min 0 s", "duration across midnight");
  assert.deepEqual(
    { left: early.bar.leftPercent, width: early.bar.widthPercent, visible: early.bar.visible },
    { left: 0, width: 5, visible: true },
    "the bar is clipped at 00:00 and keeps its part after midnight",
  );
  assert.equal(early.afterLimit, false, "a start the evening before is not after 05:00");
}

// --- A start after 10:00 ---
{
  const late = describeLoadDay({ date: "2026-11-19", started_at: "2026-11-19T10:30:00-03:00", finished_at: "2026-11-19T11:15:00-03:00" });
  assert.equal(late.start, "10:30", "the start is shown");
  assert.equal(late.duration, "45 min 0 s", "the duration is shown");
  assert.deepEqual(
    { left: late.bar.leftPercent, width: late.bar.widthPercent, visible: late.bar.visible },
    { left: 100, width: 0, visible: false },
    "a bar after 10:00 is clipped away entirely",
  );
  assert.equal(late.afterLimitNote, "após 05:00", "the note still says the start was after 05:00");
  assert.equal(late.noteSide, "before", "with no room after the bar the note sits before it");

  const straddling = loadTrackBar("2026-11-19T09:30:00-03:00", "2026-11-19T10:30:00-03:00", "2026-11-19");
  assert.deepEqual(
    { left: straddling.leftPercent, width: straddling.widthPercent, visible: straddling.visible },
    { left: 95, width: 5, visible: true },
    "a load across 10:00 is clipped at the track's end",
  );
}

// --- The track: the prototype's rows, the marks, the 05:00 boundary ---
assert.deepEqual(
  LOAD_TRACK_MARKS.map((mark) => [mark.label, mark.percent]),
  [["00h", 0], ["05h", 50], ["09h", 90]],
  "the track runs 00:00 to 10:00 with marks at 05:00 and 09:00",
);
{
  const onTime = describeLoadDay({ date: "2026-11-19", started_at: "2026-11-19T03:31:00-03:00", finished_at: "2026-11-19T04:16:00-03:00", state: "SUCCEEDED" });
  assert.deepEqual(
    { left: onTime.bar.leftPercent, width: onTime.bar.widthPercent, afterLimit: onTime.afterLimit, note: onTime.afterLimitNote },
    { left: 35.17, width: 7.5, afterLimit: false, note: null },
    "an on-time load starts at its start and is as long as its duration",
  );
  const lateRow = describeLoadDay({ date: "2026-11-18", started_at: "2026-11-18T07:25:00-03:00", finished_at: "2026-11-18T08:11:00-03:00", state: "SUCCEEDED" });
  assert.deepEqual(
    { left: lateRow.bar.leftPercent, width: lateRow.bar.widthPercent, afterLimit: lateRow.afterLimit, note: lateRow.afterLimitNote, side: lateRow.noteSide },
    { left: 74.17, width: 7.67, afterLimit: true, note: "após 05:00", side: "after" },
    "a start after 05:00 adds the note beside the bar, as the prototype draws it",
  );
  assert.equal(describeLoadDay({ date: "2026-11-19", started_at: "2026-11-19T05:00:00-03:00", finished_at: "2026-11-19T05:40:00-03:00" }).afterLimit, false, "a start at 05:00 is on time");
  assert.equal(describeLoadDay({ date: "2026-11-19", started_at: "2026-11-19T05:00:30-03:00", finished_at: "2026-11-19T05:40:00-03:00" }).afterLimit, true, "a start after 05:00 is late");
  const noStart = describeLoadDay({ date: "2026-11-19", finished_at: "2026-11-19T05:40:00-03:00" });
  assert.equal(noStart.bar, null, "a row with no start draws no bar");
  assert.equal(noStart.start, DASH, "and shows a dash for it");
  assert.equal(noStart.afterLimitNote, null, "and has no note");
  assert.equal(describeLoadDay({ date: "2026-11-19" }).state, DASH, "a missing state is a dash");
  assert.equal(describeLoadDay({ date: "2026-11-19" }).dateLabel, "19/11/2026", "the day as the screens write it");
}

// --- A missing end ---
{
  const view = describeLoadSummary(without(summary(), "finished_at"), NOW);
  const f = facts(view);
  assert.equal(f.end.value, DASH, "a missing end is a dash");
  assert.equal(f.duration.value, DASH, "with no end the duration is a dash");
  assert.equal(view.sentence, "Começou às 04:15 e terminou às —, dentro da janela esperada.", "ok sentence with the dash");
  assert.equal(
    describeLoadSummary(without(summary({ day_status: "late", started_at: "2026-11-19T07:25:00-03:00" }), "finished_at"), NOW).sentence,
    "Começou às 07:25. O início era esperado até 05:00; terminou às —.",
    "late sentence with no end names no end limit",
  );
  const row = describeLoadDay({ date: "2026-11-19", started_at: "2026-11-19T04:15:00-03:00", state: "RUNNING" });
  assert.equal(row.end, DASH, "the table's end is a dash");
  assert.equal(row.duration, DASH, "the table's duration is a dash");
  assert.deepEqual(
    { left: row.bar.leftPercent, width: row.bar.widthPercent, openEnded: row.bar.openEnded, visible: row.bar.visible },
    { left: 42.5, width: 0, openEnded: true, visible: true },
    "a start with no end is a mark at the start",
  );
}

// --- A summary dated yesterday, read just after midnight ---
{
  const justAfter = new Date("2026-11-20T00:05:00-03:00");
  const justBefore = new Date("2026-11-19T23:59:00-03:00");
  const utcNextDay = new Date("2026-11-20T01:30:00Z"); // 22:30 in São Paulo, already the 20th in UTC
  assert.equal(isLoadBeforeToday("2026-11-19", justAfter), true, "after midnight the 19th is yesterday");
  assert.equal(isLoadBeforeToday("2026-11-19", justBefore), false, "before midnight the 19th is today");
  assert.equal(isLoadBeforeToday("2026-11-19", utcNextDay), false, "the UTC date does not decide the day");
  assert.equal(isLoadBeforeToday("2026-11-20", justBefore), false, "a summary dated ahead is not before today");

  const stale = describeLoadSummary(summary(), justAfter);
  assert.equal(stale.dayLabel, "Carga de 19/11/2026 · último recorte coletado", "the block is the last cut collected");
  assert.equal(stale.isBeforeToday, true, "no data for today");
  assert.equal(stale.verdict, "Rodou no horário", "the verdict is still the collector's, not recomputed");
  assert.equal(stale.sentence, "Começou às 04:15 e terminou às 05:05, dentro da janela esperada.", "the sentence is unchanged");
  const fresh = describeLoadSummary(summary(), justBefore);
  assert.equal(fresh.dayLabel, "Carga de 19/11/2026", "today's load has the plain title");
  assert.equal(fresh.isBeforeToday, false, "data for today");
  assert.equal(describeLoadSummary(summary(), utcNextDay).dayLabel, "Carga de 19/11/2026", "22:30 in São Paulo is still today");
}

// --- Dispatch and dates ---
assert.equal(describeDispatchExpected(true), "● Padrão de disparo por arquivo, como esperado", "dispatch as expected");
assert.equal(describeDispatchExpected(false), "Configuração diferente do esperado", "dispatch not as expected");
assert.equal(describeDispatchExpected(undefined), null, "absent dispatch_expected shows neither sentence");
assert.equal(describeDispatchExpected(null), null, "null dispatch_expected shows neither sentence");
assert.equal(formatLoadDate("2026-11-05"), "05/11/2026", "a calendar date");
assert.equal(formatLoadDate(undefined), DASH, "a missing date");

console.log("PASS (unit): table F verdicts, sentences, facts, durations, midnight, a start after 10:00, a missing end and yesterday's summary");

// --- Server half: the renewal command from the config route to the capabilities answer ---
const base = process.env.SCOTTY_TEST_URL;
if (!base) {
  console.log("SKIP server half: SCOTTY_TEST_URL is not set");
  process.exit(0);
}

const KEY = "workRenewCommand";
const COMMAND = "renew-session --profile example";
const call = async (method, url, body) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text) };
};
const capabilities = async () => (await call("GET", "/api/capabilities")).body;
const config = async () => (await call("GET", "/api/config")).body;

try {
  assert.equal((await capabilities())[KEY], null, "absent by default: the capabilities answer carries null");
  assert.ok(!Object.hasOwn(await config(), KEY), "absent by default: the public config has no key");

  let put = await call("PUT", "/api/config", { [KEY]: `  ${COMMAND}  ` });
  assert.equal(put.status, 200, put.text);
  assert.equal(put.body[KEY], COMMAND, "the PUT answer carries the trimmed command");
  assert.equal((await config())[KEY], COMMAND, "the public config carries the command");
  assert.equal((await capabilities())[KEY], COMMAND, "the capabilities answer carries the command");

  const longest = "r".repeat(200);
  put = await call("PUT", "/api/config", { [KEY]: longest });
  assert.equal(put.status, 200, `200 characters are accepted: ${put.text}`);
  assert.equal((await capabilities())[KEY], longest, "the 200-character command reaches the capabilities answer");
  put = await call("PUT", "/api/config", { [KEY]: COMMAND });
  assert.equal(put.status, 200, put.text);

  for (const [label, value] of [
    ["201 characters", "r".repeat(201)],
    ["a line break", "renew-session\n--profile example"],
    ["an escape character", "renew-session \u001b[31m"],
  ]) {
    const before = await config();
    const refused = await call("PUT", "/api/config", { [KEY]: value });
    assert.equal(refused.status, 400, `${label} is refused: ${refused.text}`);
    assert.equal(refused.body.code, "invalid_config", `${label} answers invalid_config`);
    assert.deepEqual(await config(), before, `${label} changes nothing`);
    assert.equal((await capabilities())[KEY], COMMAND, `${label} leaves the command in the capabilities answer`);
  }

  put = await call("PUT", "/api/config", { [KEY]: "" });
  assert.equal(put.status, 200, put.text);
  assert.ok(!Object.hasOwn(put.body, KEY), "an empty string removes the key");
  assert.equal((await capabilities())[KEY], null, "the capabilities answer is back to null");

  put = await call("PUT", "/api/config", { [KEY]: COMMAND });
  assert.equal(put.status, 200, put.text);
  put = await call("PUT", "/api/config", { [KEY]: null });
  assert.equal(put.status, 200, put.text);
  assert.ok(!Object.hasOwn(await config(), KEY), "null removes the key");
  assert.equal((await capabilities())[KEY], null, "and the capabilities answer is null again");
  console.log("PASS (server): workRenewCommand is set, refused, cleared and carried by the capabilities answer");
} finally {
  await call("PUT", "/api/config", { [KEY]: null }).catch(() => {});
}
