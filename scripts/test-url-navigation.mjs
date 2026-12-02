// URL state regression fixtures. All project requests are intercepted.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const nodeRequire = createRequire(import.meta.url);
import ts from 'typescript';
import { chromium } from 'playwright';
import { capabilitiesBody, viewerModeBody, snapshotBody, allBeadsBody, sprintsBody, failUnknown } from "./lib/api-responders.mjs";
import { countCopies, expectOneCopy } from "./lib/copy-count.mjs";
const cache = new Map();
function load(relative) {
  const url = new URL(relative, import.meta.url);
  if (cache.has(url.href)) return cache.get(url.href);
  const exports = {};
  cache.set(url.href, exports);
  const code = ts.transpileModule(readFileSync(url, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, URL, URLSearchParams, require: name => name.startsWith(".") ? load(new URL(`${name}.ts`, url).href) : nodeRequire(name) });
  return exports;
}
const plain = value => JSON.parse(JSON.stringify(value));
const {
  filtersFromSearchParams: parse,
  writeFiltersToSearchParams: write,
  normalizeLegacySprintParams: normalizeLegacy,
  matchesFilters,
  labelOptionsFrom,
  activeFilterCount,
  emptyFilters,
} = load('../lib/filters.ts');

// Base round trip (no sprint).
const parsed = parse(new URLSearchParams('status=open&status=bad&type=task&type=no&priority=0&priority=4&priority=4&priority=5&priority=%20&priority=1.5&origin=human&origin=unknown&label=a%26b&label=a%26b&assignee=&assignee=__unassigned__&q=hello'));
assert.deepEqual(plain(parsed), { status:['open'],type:['task'],priority:[0,4],origin:['human'],labels:['a&b'],assignee:['','__unassigned__'],projects:[],sprint:null,search:'hello' });
const roundtrip = new URLSearchParams('view=list&bead=alpha&custom=keep&archived=1&done=7');
write(roundtrip, parsed);
assert.deepEqual(plain(parse(roundtrip)), plain(parsed));
for (const [key,value] of [['view','list'],['bead','alpha'],['custom','keep'],['archived','1'],['done','7']]) assert.equal(roundtrip.get(key),value);

// Sprint facet pure parsing, writing, legacy rewrite, precedence, AND matching, and label options.
{
  const S1 = '2026-11-23';
  const S2 = '2026-11-16';
  const withSprint = parse(new URLSearchParams(`sprint=${S1}&label=ui&custom=keep`));
  assert.equal(withSprint.sprint, S1);
  assert.deepEqual(plain(withSprint.labels), ['ui']);
  assert.equal(activeFilterCount(withSprint), 2);
  const out = new URLSearchParams('view=board&done=all&custom=keep');
  write(out, withSprint);
  assert.equal(out.get('sprint'), S1);
  assert.deepEqual(out.getAll('label'), ['ui']);
  assert.equal(out.get('done'), 'all');
  assert.equal(out.get('custom'), 'keep');

  const withNone = parse(new URLSearchParams('sprint=none'));
  assert.equal(withNone.sprint, 'none');
  const outNone = new URLSearchParams();
  write(outNone, withNone);
  assert.equal(outNone.get('sprint'), 'none');

  // Legacy sole label=sprint:<id> is read into sprint and rewritten on write.
  const legacy = parse(new URLSearchParams(`label=sprint%3A${S1}`));
  assert.equal(legacy.sprint, S1);
  assert.deepEqual(plain(legacy.labels), []);
  const rewritten = new URLSearchParams(`label=sprint%3A${S1}&done=all`);
  write(rewritten, legacy);
  assert.equal(rewritten.get('sprint'), S1);
  assert.deepEqual(rewritten.getAll('label'), []);
  assert.equal(rewritten.get('done'), 'all');

  // Both forms at once: sprint= decides, and any sprint: label is dropped.
  const both = parse(new URLSearchParams(`sprint=${S1}&label=sprint%3A${S2}&label=ui`));
  assert.equal(both.sprint, S1);
  assert.deepEqual(plain(both.labels), ['ui']);
  const bothOut = new URLSearchParams(`sprint=${S1}&label=sprint%3A${S2}&label=ui`);
  normalizeLegacy(bothOut);
  assert.equal(bothOut.get('sprint'), S1);
  assert.deepEqual(bothOut.getAll('label'), ['ui']);

  // Two labels with no sprint= remain plain labels.
  const twoLabels = parse(new URLSearchParams(`label=sprint%3A${S1}&label=ui`));
  assert.equal(twoLabels.sprint, null);
  assert.deepEqual(plain(twoLabels.labels), [`sprint:${S1}`, 'ui']);

  // Matching: sprint ANDs with other facets; sprint=none excludes orphan sprint labels.
  const mk = (id, labels = [], extra = {}) => ({ id, title: id, status: 'open', issue_type: 'task', priority: 1, labels, dependencies: [], created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:00:00Z', ...extra });
  const sample = [
    mk('in-s1-ui', [`sprint:${S1}`, 'ui', 'size:M']),
    mk('in-s1-plain', [`sprint:${S1}`]),
    mk('in-s2-ui', [`sprint:${S2}`, 'ui']),
    mk('orphan', ['sprint:1999-01-01', 'ui']),
    mk('unassigned-sprint', ['ui']),
    mk('plain', []),
  ];
  assert.deepEqual(sample.filter(b => matchesFilters(b, { ...emptyFilters, sprint: S1, labels: ['ui'] }, [])).map(b => b.id), ['in-s1-ui']);
  assert.deepEqual(sample.filter(b => matchesFilters(b, { ...emptyFilters, sprint: 'none' }, [])).map(b => b.id), ['unassigned-sprint', 'plain']);
  assert.deepEqual(sample.filter(b => matchesFilters(b, { ...emptyFilters, sprint: 'none', labels: ['ui'] }, [])).map(b => b.id), ['unassigned-sprint']);
  assert.deepEqual(plain(labelOptionsFrom(sample)).map(o => o.value), ['size:M', 'ui']);
}

const base = process.env.SCOTTY_TEST_URL; assert.ok(base, 'Set SCOTTY_TEST_URL');
const S1 = '2026-11-23';
const S2 = '2026-11-16';
const T = '2026-09-01T00:00:00Z';
const bead = (id, extra={}) => ({id,title:`Task ${id}`,status:'open',issue_type:'task',priority:1,labels:[],dependencies:[],created_at:T,updated_at:T,...extra});
const beads = [
  bead('alpha',{assignee:'Alice',labels:['a&b',`sprint:${S1}`,'size:M']}),
  bead('beta',{assignee:'Bob',labels:[`sprint:${S2}`]}),
  bead('blank'),
  bead('literal',{assignee:'__unassigned__',labels:['sprint:1999-01-01']}),
  bead('archived',{labels:['archived']}),
  bead('recent',{assignee:'Carol',status:'closed',closed_at:new Date().toISOString()}),
  bead('old',{assignee:'Carol',status:'closed',closed_at:'2020-01-01T00:00:00Z',labels:[`sprint:${S1}`]}),
  bead('epic-1',{title:'Epic one',issue_type:'epic'}),
];
const SPRINTS = [
  { id: S2, name: 'Running', start: S2, end: '2026-11-22', capacity: 20, state: 'active', createdAt: T, startedAt: T, closedAt: null, planned: null, unreadableAtStart: [], summary: null, pending: [] },
  { id: S1, name: 'Plan A', start: S1, end: '2026-11-29', capacity: 20, state: 'planned', createdAt: T, startedAt: null, closedAt: null, planned: null, unreadableAtStart: [], summary: null, pending: [] },
];
const mergedDemo = beads.map(b => ({ ...b, id: `demo:${b.id}`, local_id: b.id, project: { id: 'demo', name: 'Demo' } }));

const browser = await chromium.launch();
let page;
try {
  const context = await browser.newContext({viewport:{width:1600,height:1100}});
  page = await context.newPage(); page.setDefaultTimeout(10000);
  const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/**', (route) => failUnknown(route));
  await page.route('**/api/projects', (route) => route.fulfill({ json: { projects: [{ id: 'demo', name: 'Demo', path: null, hasBeads: true }] } }));
  await page.route('**/api/p/demo/**',route=>{
    const path=new URL(route.request().url()).pathname;
    assert.equal(route.request().method(),'GET','navigation must not mutate project data');
    if(path.endsWith('/beads/stream')) return route.abort();
    if(path.endsWith('/beads')) return route.fulfill({json:{beads,meta:{kind:'demo',humanActor:'reviewer',humanAllowlist:['reviewer'],pollIntervalMs:300000}}});
    const found=beads.find(b=>path.endsWith(`/beads/${b.id}`));
    if (found) return route.fulfill({json:found});
    if (new URL(route.request().url()).pathname.endsWith("/order") || new URL(route.request().url()).pathname.endsWith("/orders")) return route.fulfill({ json: { orders: {} } });
    if (new URL(route.request().url()).pathname.endsWith("/activity")) return route.fulfill({ json: { items: [] } });
    return failUnknown(route);
  });
  await page.route("**/api/capabilities", (route) => route.fulfill({ json: capabilitiesBody() }));
  await page.route("**/api/work/snapshot", (route) => route.fulfill({ json: snapshotBody() }));
  await page.route("**/api/viewer-mode", (route) => route.fulfill({ json: viewerModeBody({ readOnly: false }) }));
  await page.route("**/api/all/beads", (route) => route.fulfill({ json: allBeadsBody({ beads: mergedDemo, projects: [{ id: 'demo', name: 'Demo', kind: 'demo', count: beads.length }], failed: [] }) }));
  await page.route("**/api/sprints", (route) => route.fulfill({ json: sprintsBody({ sprints: SPRINTS }) }));
  // Every view this script lands on but Focus has one search input. A load once left a hidden
  // server-rendered copy of the page beside the client-rendered one, so each landing counts them.
  const SEARCH='input[data-search]';
  const heading=async name=>{await page.getByRole('heading',{name,exact:true}).waitFor();if(name!=='Focus') await expectOneCopy(page,SEARCH,`${name} at ${page.url()}`);};
  const nav=async name=>{await page.getByRole('button',{name,exact:true}).click();await heading(name);};
  const search=()=>page.locator('input[data-search]');
  const expectIds=async expected=>{await page.waitForFunction(wanted=>JSON.stringify([...new Set([...document.querySelectorAll('main [data-keyboard-bead-id]')].map(n=>n.dataset.keyboardBeadId))].sort())===JSON.stringify(wanted),[...expected].sort());};
  const params=()=>new URL(page.url()).searchParams;
  const sprintTrigger=()=>page.getByTestId('sprint-menu-trigger');
  const sprintOption=val=>page.getByTestId('sprint-menu').locator(`[data-sprint-value="${val}"]`);

  await countCopies(page,[SEARCH]);
  await page.goto(`${base}/p/demo?view=list&assignee=&custom=keep#anchor`);
  await heading('List'); await expectIds(['blank']);
  await nav('Board'); await expectIds(['blank']);
  assert.equal(params().get('assignee'),'');
  assert.equal(new URL(page.url()).hash,'#anchor');
  await page.reload(); await heading('Board'); await expectIds(['blank']);
  await page.goBack(); await heading('List'); await expectIds(['blank']);
  await page.goForward(); await heading('Board');
  await page.getByTitle('Clear all filters',{exact:true}).click();
  await expectIds(['alpha','beta','blank','literal','recent','old']);
  await page.evaluate(()=>{window.__navigationMarker='same document';});
  await search().fill('Task'); await search().fill('Task alpha');
  await expectIds(['alpha']);
  await page.goBack(); await expectIds(['alpha','beta','blank','literal','recent','old']);
  assert.equal(await search().inputValue(),'');
  await page.goForward(); await expectIds(['alpha']);
  assert.equal(await search().inputValue(),'Task alpha');
  assert.equal(await page.evaluate(()=>window.__navigationMarker),'same document');
  // A bookmark's existing search gets a new edit entry, rather than being replaced.
  await page.goto(`${base}/p/demo?view=list&q=Task`); await heading('List');
  await search().fill('Task beta'); await expectIds(['beta']);
  // Back moves the URL at once; the input follows when the router commits the traversal.
  await page.goBack(); await heading('List');
  await page.waitForFunction(want=>document.querySelector('input[data-search]')?.value===want,'Task');
  assert.equal(await search().inputValue(),'Task');
  // Clear All is one atomic entry and preserves the independent Done window.
  await page.goto(`${base}/p/demo?view=board&archived=1&assignee=Alice&label=a%26b&done=7&custom=keep#anchor`);
  await heading('Board'); await expectIds(['alpha']);
  await page.getByTitle('Clear all filters',{exact:true}).click();
  await expectIds(['alpha','beta','blank','literal','recent']);
  assert.equal(params().get('done'),'7'); assert.equal(params().get('archived'),null); assert.equal(params().get('custom'),'keep');
  await page.goBack(); await expectIds(['alpha']); assert.equal(params().get('archived'),'1'); assert.equal(params().get('label'),'a&b');
  await page.goForward(); await expectIds(['alpha','beta','blank','literal','recent']);
  await page.locator('select').filter({has:page.locator('option[value="365"]')}).selectOption('');
  await expectIds(['alpha','beta','blank','literal','recent','old']);
  assert.equal(params().get('done'),null);
  await page.goto(`${base}/p/demo?view=board&done=nonsense&assignee=__unassigned__`); await heading('Board'); await expectIds(['literal']);
  await page.goto(`${base}/p/demo?view=invalid`); await heading('Board');
  await page.goto(`${base}/p/demo?view=focus`); await heading('Focus');

  // Sprint facet: round trip across Board and List, preserving unrelated parameters.
  await page.goto(`${base}/p/demo?view=board&sprint=${S1}&custom=keep#anchor`);
  await heading('Board'); await expectIds(['alpha','old']);
  await nav('List'); await expectIds(['alpha','old']);
  assert.equal(params().get('sprint'), S1);
  assert.equal(params().get('custom'), 'keep');
  assert.equal(new URL(page.url()).hash, '#anchor');
  await page.reload(); await heading('List'); await expectIds(['alpha','old']);

  // Old form (sole label=sprint:<id>) is read and rewritten at the next navigation.
  await page.goto(`${base}/p/demo?view=board&label=sprint%3A${S1}&custom=keep`);
  await heading('Board'); await expectIds(['alpha','old']);
  await nav('List'); await expectIds(['alpha','old']);
  assert.equal(params().get('sprint'), S1, 'old sole label=sprint:<id> rewritten to sprint=');
  assert.deepEqual(params().getAll('label'), [], 'old sprint label removed on rewrite');
  assert.equal(params().get('custom'), 'keep');

  // Both forms at once: sprint= decides and label=sprint:<other> is dropped at the next navigation.
  await page.goto(`${base}/p/demo?view=board&sprint=${S1}&label=sprint%3A${S2}&label=a%26b`);
  await heading('Board'); await expectIds(['alpha']);
  await nav('List'); await expectIds(['alpha']);
  assert.equal(params().get('sprint'), S1, 'sprint= decides when both forms are present');
  assert.deepEqual(params().getAll('label'), ['a&b'], 'only the sprint: label is dropped');

  // One Back undoes a sprint pick (both sprint= and done=all widened in one history entry).
  await page.goto(`${base}/p/demo?view=board&done=7`);
  await heading('Board'); await expectIds(['alpha','beta','blank','literal','recent']);
  await sprintTrigger().click();
  await sprintOption(S1).click();
  await expectIds(['alpha','old']);
  assert.equal(params().get('sprint'), S1);
  assert.equal(params().get('done'), null, 'choosing a sprint widens done to all (page default)');
  await page.goBack();
  await expectIds(['alpha','beta','blank','literal','recent']);
  assert.equal(params().get('sprint'), null, 'one Back removes the sprint');
  assert.equal(params().get('done'), '7', 'one Back restores the Done period too');
  await page.goForward();
  await expectIds(['alpha','old']);
  assert.equal(params().get('sprint'), S1);
  assert.equal(params().get('done'), null);

  // "Any sprint" and "Clear all" remove the sprint and leave the Done period where it is.
  await page.goto(`${base}/p/demo?view=board&sprint=${S1}&done=7`);
  await heading('Board'); await expectIds(['alpha']);
  await sprintTrigger().click();
  await sprintOption('any').click();
  await expectIds(['alpha','beta','blank','literal','recent']);
  assert.equal(params().get('sprint'), null);
  assert.equal(params().get('done'), '7', 'Any sprint leaves Done period untouched');

  await page.goto(`${base}/p/demo?view=board&sprint=${S1}&done=7`);
  await heading('Board'); await expectIds(['alpha']);
  await page.getByTitle('Clear all filters', { exact: true }).click();
  await expectIds(['alpha','beta','blank','literal','recent']);
  assert.equal(params().get('sprint'), null);
  assert.equal(params().get('done'), '7', 'Clear all removes sprint and leaves Done period untouched');

  // sprint=none shows beads with no sprint: label and excludes beads with an orphan sprint label.
  await page.goto(`${base}/p/demo?view=board&sprint=none`);
  await heading('Board'); await expectIds(['blank','recent']);
  await nav('List'); await expectIds(['blank','recent']);

  // Board -> Epics -> Board: Epics ignores sprint= while keeping it in the URL.
  await page.goto(`${base}/p/demo?view=board&sprint=${S1}`);
  await heading('Board'); await expectIds(['alpha','old']);
  await page.locator('aside nav').getByRole('button', { name: /^Epics/ }).click();
  await heading('Epics');
  await page.locator('[data-epic-id="epic-1"]').waitFor();
  assert.equal(params().get('sprint'), S1, 'Epics keeps sprint= in the URL');
  await nav('Board');
  await expectIds(['alpha','old']);
  assert.equal(params().get('sprint'), S1, 'returning to Board restores the sprint filter');

  // Real Back/Forward restores drawer ids recorded alongside view/filter entries.
  await page.goto(`${base}/p/demo?view=board&bead=alpha&custom=keep#anchor`);
  const dialog=page.getByRole('dialog'); await dialog.getByText('Task alpha',{exact:true}).waitFor();
  await page.evaluate(()=>{const url=new URL(location.href);url.searchParams.set('view','list');url.searchParams.set('bead','beta');history.pushState(null,'',url);});
  await page.goBack(); await dialog.getByText('Task alpha',{exact:true}).waitFor();
  await page.goForward(); await dialog.getByText('Task beta',{exact:true}).waitFor();
  assert.equal(params().get('bead'),'beta');
  await page.goBack(); await dialog.getByText('Task alpha',{exact:true}).waitFor();
  // A history change with the same bead preserves the actual editable draft.
  await context.request.put(`${base}/api/viewer-mode`,{data:{readOnly:false}});
  await page.getByRole('button',{name:'Read Only Mode',exact:true}).waitFor({state:'detached'});
  const draft=page.getByPlaceholder(/^Comment as/); await draft.fill('Keep draft across history');
  await page.evaluate(()=>{const url=new URL(location.href);url.searchParams.set('q','alpha');history.pushState(null,'',url);});
  await page.goBack(); assert.equal(await draft.inputValue(),'Keep draft across history');
  await page.goForward(); assert.equal(await draft.inputValue(),'Keep draft across history');
  assert.equal(params().get('custom'),'keep'); assert.equal(new URL(page.url()).hash,'#anchor');
  assert.deepEqual(errors,[]);
  console.log('PASS: URL parsing, shared filters, sprint facet round trip/rewrite/precedence/history/epics, explicit views/default fallback, search history, atomic clear, Done window, browser Back/Forward, drawer restoration and draft preservation');
} catch(error) { console.error({url:page?.url(),body:page?(await page.locator('body').innerText()).slice(0,3000):''}); throw error; }
finally {await browser.close();}
