// Sprint records. The first half is pure: lib/sprint-model.ts and lib/sprints.ts load without a
// build and the store runs against a file under os.tmpdir(). The second half needs
// SCOTTY_TEST_URL (an isolated server, which has a throwaway config directory of its own).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const { z } = require('zod');
const loaded = {};
function load(name, fsOverride = null) {
  if (!fsOverride && loaded[name]) return loaded[name];
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(new URL(`../lib/${name}.ts`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const req = (id) => {
    if (id === './sprint-model') return load('sprint-model');
    if (id === 'server-only') return {};
    if (fsOverride && (id === 'node:fs' || id === 'fs')) return fsOverride;
    return require(id);
  };
  vm.runInNewContext(code, { exports, require: req, structuredClone, Date, process }, { filename: name });
  if (!fsOverride) loaded[name] = exports;
  return exports;
}

// Pinned copy of the version-1 reader as it existed on `main` before version 2.
// Kept self-contained here so it never changes alongside lib/sprint-model.ts or lib/sprints.ts.
const pinnedV1Reader = (() => {
  function isRealDate(value) {
    const [y, m, d] = value.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  }
  const dateSchema = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date written YYYY-MM-DD')
    .refine(isRealDate, 'must be a real calendar date');
  const nameSchema = z.string().trim().min(1).max(80);
  const capacitySchema = z.number().int().min(0).max(9999);
  const sizeSchema = z.enum(['S', 'M', 'L', 'XL']);
  const beadRefSchema = z.object({
    projectId: z.string(),
    projectName: z.string(),
    id: z.string(),
    title: z.string(),
    size: sizeSchema.nullable(),
    points: z.number(),
  });
  const sprintSummarySchema = z.object({
    plannedCount: z.number(),
    plannedPoints: z.number(),
    done: z.array(beadRefSchema),
    spillover: z.array(beadRefSchema),
    added: z.array(beadRefSchema),
    removed: z.array(beadRefSchema),
    unreadable: z.array(z.string()),
  });
  const sprintSchema = z.object({
    id: dateSchema,
    name: nameSchema,
    start: dateSchema,
    end: dateSchema,
    capacity: capacitySchema,
    state: z.enum(['planned', 'active', 'closing', 'closed']),
    createdAt: z.string(),
    startedAt: z.string().nullable(),
    closedAt: z.string().nullable(),
    planned: z.array(beadRefSchema).nullable(),
    unreadableAtStart: z.array(z.string()),
    summary: sprintSummarySchema.nullable(),
    pending: z.array(beadRefSchema),
  });
  const fileSchema = z.object({
    version: z.literal(1),
    sprints: z.array(sprintSchema),
  });
  return function readV1(filePath) {
    const text = fs.readFileSync(filePath, 'utf8');
    try {
      return fileSchema.parse(JSON.parse(text)).sprints;
    } catch (e) {
      const why = e instanceof z.ZodError ? 'it does not match the expected shape' : 'it is not valid JSON';
      throw new Error(`The sprints file ${filePath} is damaged: ${why}. Fix or remove it by hand.`);
    }
  };
})();
// Values built inside the vm context carry its prototypes; compare them as plain data.
const plain = (v) => JSON.parse(JSON.stringify(v));
const rejects = async (promise, check) => {
  let caught;
  try { await promise; } catch (e) { caught = e; }
  assert.ok(caught, 'expected a rejection');
  check?.(caught);
  return caught;
};

// ---------------------------------------------------------------- pure half: the model
const model = load('sprint-model');
for (const [label, points] of [['size:S', 1], ['size:M', 2], ['size:L', 3], ['size:XL', 5], ['size:huge', 0]]) {
  assert.equal(model.pointsOf(['x', label]), points, label);
}
assert.equal(model.pointsOf([]), 0);
assert.equal(model.sizeOf(['size:huge']), null);
assert.equal(model.sizeOf(['a']), null);
assert.equal(model.sizeOf(['size:huge', 'size:M']), 'M', 'the first label on the scale wins');
assert.equal(model.sizeOf(['size:toString']), null, 'a name from the prototype is not a size');
assert.equal(model.pointsOf(['size:XL']), 5);
assert.deepEqual(plain(model.sprintIdsOf(['a', 'sprint:2026-11-23', 'sprint:2026-11-30'])), ['2026-11-23', '2026-11-30']);
assert.equal(model.sprintLabel('2026-11-23'), 'sprint:2026-11-23');

const good = { name: 'Two weeks', start: '2026-11-23', end: '2026-12-06', capacity: 30 };
assert.equal(model.createSprintSchema.safeParse(good).success, true);
assert.equal(model.createSprintSchema.parse({ ...good, name: '  padded  ' }).name, 'padded', 'the name is trimmed');
assert.equal(model.createSprintSchema.safeParse({ ...good, end: good.start }).success, true, 'a one-day sprint is allowed');
assert.equal(model.createSprintSchema.safeParse({ ...good, capacity: 0 }).success, true);
assert.equal(model.createSprintSchema.safeParse({ ...good, capacity: null }).success, true, 'null capacity is allowed');
assert.equal(model.createSprintSchema.parse({ ...good, capacity: null }).capacity, null);
assert.equal(model.createSprintSchema.parse({ name: good.name, start: good.start, end: good.end }).capacity, null, 'omitted capacity defaults to null');
assert.equal(model.createSprintSchema.safeParse({ ...good, capacity: 9999 }).success, true);
const bad = (patch, field) => {
  const res = model.createSprintSchema.safeParse({ ...good, ...patch });
  assert.equal(res.success, false, JSON.stringify(patch));
  assert.ok(res.error.issues.some((i) => i.path.includes(field) || (field === '' && i.path.length === 0)), `${JSON.stringify(patch)} names ${field}: ${JSON.stringify(res.error.issues)}`);
};
bad({ name: '' }, 'name');
bad({ name: '   ' }, 'name');
bad({ name: 'x'.repeat(81) }, 'name');
bad({ start: '2026-02-30' }, 'start');
bad({ end: '2026-02-30' }, 'end');
bad({ start: '2026-13-01' }, 'start');
bad({ start: '26-11-23' }, 'start');
bad({ end: '2026-11-22' }, 'end');
bad({ capacity: -1 }, 'capacity');
bad({ capacity: 1.5 }, 'capacity');
bad({ capacity: 10000 }, 'capacity');
bad({ capacity: Number.NaN }, 'capacity');
bad({ capacity: '10' }, 'capacity');
bad({ extra: 1 }, '');
assert.equal(model.createSprintSchema.safeParse({ ...good, name: 'x'.repeat(80) }).success, true);
assert.equal(model.patchSprintSchema.safeParse({}).success, false, 'a patch needs a key');
for (const body of [{ start: '2026-11-24' }, { id: 'x' }, { state: 'closed' }, { capacity: 3, nope: 1 }]) {
  assert.equal(model.patchSprintSchema.safeParse(body).success, false, JSON.stringify(body));
}
assert.equal(model.patchSprintSchema.safeParse({ capacity: 3 }).success, true);
assert.equal(model.patchSprintSchema.safeParse({ capacity: 0 }).success, true);
assert.equal(model.patchSprintSchema.safeParse({ capacity: null }).success, true);

// ---------------------------------------------------------------- pure half: the store
const { createSprintStore, SprintError } = load('sprints');
const dirs = [];
const tmpDir = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sprints-')); dirs.push(d); return d; };
try {
  const dir = tmpDir();
  const file = path.join(dir, 'nested', 'sprints.json');
  const store = createSprintStore(file);
  assert.deepEqual(plain(await store.list()), [], 'a missing file is an empty list');
  await rejects(store.get('2026-11-23'), (e) => assert.equal(e.code, 'unknown_sprint'));

  const made = await store.create(good);
  assert.equal(made.id, '2026-11-23');
  assert.equal(made.state, 'planned');
  assert.equal(made.planned, null);
  assert.deepEqual(plain(made.pending), []);
  assert.deepEqual(plain(await store.get(made.id)), plain(made));
  assert.deepEqual(plain(await store.list()), [plain(made)]);
  const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(onDisk.version, 2);
  assert.equal(onDisk.sprints.length, 1);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['sprints.json'], 'no temp file and no backup for a missing file');
  assert.throws(() => pinnedV1Reader(file), (e) => e.message.includes(file), 'pinned v1 reader refuses a version-2 file by name');

  await rejects(store.create(good), (e) => assert.equal(e.code, 'sprint_exists'));
  assert.equal((await store.list()).length, 1, 'a refused create writes nothing');
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['sprints.json']);

  const patched = await store.patch(made.id, { capacity: 12 });
  assert.equal(patched.capacity, 12);
  assert.deepEqual(plain({ ...patched, capacity: 0 }), plain({ ...made, capacity: 0 }), 'patch changes only the keys given');
  await rejects(store.patch(made.id, { end: '2026-11-01' }), (e) => assert.ok(e.issues?.some((i) => i.path[0] === 'end'), 'end before start'));
  await rejects(store.patch(made.id, {}), (e) => assert.ok(e.issues));
  await rejects(store.patch('2030-01-01', { capacity: 1 }), (e) => assert.equal(e.code, 'unknown_sprint'));

  // The ordering is by start date, not by when the record was written.
  await store.create({ ...good, start: '2026-11-09', end: '2026-11-20' });
  await store.create({ ...good, start: '2027-01-04', end: '2027-01-10' });
  assert.deepEqual(plain((await store.list()).map((s) => s.start)), ['2026-11-09', '2026-11-23', '2027-01-04']);

  // Nothing is cached: a record another process wrote is seen by the next call.
  const foreign = JSON.parse(fs.readFileSync(file, 'utf8'));
  foreign.sprints.push({ ...foreign.sprints[0], id: '2026-12-21', start: '2026-12-21', end: '2026-12-27', name: 'Other process' });
  fs.writeFileSync(file, JSON.stringify(foreign));
  assert.ok((await store.list()).some((s) => s.name === 'Other process'), 'list re-reads the file');
  assert.equal((await store.get('2026-12-21')).name, 'Other process', 'get re-reads the file');

  // mutate is one step and keeps the id.
  const mutated = await store.mutate('2026-12-21', (s) => ({ ...s, state: 'active', startedAt: 'now' }));
  assert.equal(mutated.state, 'active');
  assert.equal((await store.get('2026-12-21')).startedAt, 'now');
  await rejects(store.mutate('2026-12-21', (s) => ({ ...s, id: 'other' })));
  await rejects(store.mutate('2030-01-01', (s) => s), (e) => assert.equal(e.code, 'unknown_sprint'));

  // Closing and closing-in-progress sprints are neither edited nor deleted; an active one is not deleted.
  await rejects(store.remove('2026-12-21'), (e) => assert.equal(e.code, 'sprint_not_deletable'));
  assert.equal((await store.patch('2026-12-21', { name: 'Active can be renamed' })).name, 'Active can be renamed');
  for (const state of ['closing', 'closed']) {
    await store.mutate('2026-12-21', (s) => ({ ...s, state }));
    await rejects(store.patch('2026-12-21', { capacity: 1 }), (e) => assert.equal(e.code, 'sprint_not_editable', state));
    await rejects(store.remove('2026-12-21'), (e) => assert.equal(e.code, 'sprint_not_deletable', state));
  }

  await store.remove('2026-11-09');
  assert.ok(!(await store.list()).some((s) => s.id === '2026-11-09'), 'remove drops the sprint');
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['sprints.json']);

  // Twenty creates started together all land.
  const busy = createSprintStore(path.join(tmpDir(), 'sprints.json'));
  const days = Array.from({ length: 20 }, (_, i) => `2027-03-${String(i + 1).padStart(2, '0')}`);
  await Promise.all(days.map((d) => busy.create({ ...good, start: d, end: '2027-04-30' })));
  assert.deepEqual(plain((await busy.list()).map((s) => s.start)), days, 'twenty concurrent creates leave twenty sprints');
  assert.equal(JSON.parse(fs.readFileSync(busy.file, 'utf8')).sprints.length, 20);
  // A failing step does not stall the queue behind it.
  await rejects(busy.create(good.start && { ...good, start: days[0], end: '2027-04-30' }));
  await busy.create({ ...good, start: '2028-01-03', end: '2028-01-09' });
  assert.equal((await busy.list()).length, 21, 'the queue survives a refused step');

  // A damaged file is reported by path and left alone, whichever call finds it.
  const v1NullSprint = {
    id: '2026-11-23', name: 'Bad v1', start: '2026-11-23', end: '2026-12-06', capacity: null,
    state: 'planned', createdAt: '2026-11-01T00:00:00.000Z', startedAt: null, closedAt: null,
    planned: null, unreadableAtStart: [], summary: null, pending: [],
  };
  for (const content of [
    '{not json',
    '{"version":1,"sprints":[{"id":1}]}',
    '{"version":3,"sprints":[]}',
    JSON.stringify({ version: 1, sprints: [v1NullSprint] }),
  ]) {
    const damaged = path.join(tmpDir(), 'sprints.json');
    fs.writeFileSync(damaged, content);
    const broken = createSprintStore(damaged);
    const calls = {
      list: () => broken.list(),
      get: () => broken.get('2026-11-23'),
      create: () => broken.create(good),
      patch: () => broken.patch('2026-11-23', { capacity: 1 }),
      remove: () => broken.remove('2026-11-23'),
      mutate: () => broken.mutate('2026-11-23', (s) => s),
    };
    for (const [name, call] of Object.entries(calls)) {
      await rejects(call(), (e) => {
        assert.ok(e instanceof SprintError, `${name} on ${content}`);
        assert.equal(e.code, 'sprints_file_invalid');
        assert.ok(e.message.includes(damaged), `${name} names the file: ${e.message}`);
      });
    }
    assert.equal(fs.readFileSync(damaged, 'utf8'), content, 'the damaged file is untouched');
    assert.deepEqual(fs.readdirSync(path.dirname(damaged)), ['sprints.json']);
  }

  // Version 1 -> Version 2 migration, backup, existing backup, v2 no-backup, failure injection, null & 0 capacities.
  const makeRecord = (start, capacity) => ({
    id: start, name: `Sprint ${start}`, start, end: start.replace(/-\d\d$/, '-28'), capacity,
    state: 'planned', createdAt: '2026-11-01T00:00:00.000Z', startedAt: null, closedAt: null,
    planned: null, unreadableAtStart: [], summary: null, pending: [],
  });

  // 1. Version-1 file read, then first write produces version 2 and sprints.v1.json (byte for byte, mode 0600), once.
  {
    const prevUmask = process.umask(0o022);
    try {
      const v1Dir = tmpDir();
      const v1File = path.join(v1Dir, 'sprints.json');
      const backupFile = path.join(v1Dir, 'sprints.v1.json');
      // Deliberately compact JSON with a trailing newline so byte-for-byte preservation is tested strictly.
      const v1Raw = Buffer.from(
        `${JSON.stringify({ version: 1, sprints: [makeRecord('2026-11-02', 20), makeRecord('2026-11-16', 0)] })}\n`,
        'utf8',
      );
      fs.writeFileSync(v1File, v1Raw);
      const v1Store = createSprintStore(v1File);

      // Reading a version-1 file works and writes neither the file nor a backup.
      const readBack = await v1Store.list();
      assert.deepEqual(plain(readBack.map((s) => [s.id, s.capacity])), [['2026-11-02', 20], ['2026-11-16', 0]]);
      assert.equal((await v1Store.get('2026-11-16')).capacity, 0, 'zero capacity is preserved on v1 read');
      assert.deepEqual(fs.readFileSync(v1File), v1Raw, 'reading a v1 file leaves it untouched');
      assert.deepEqual(fs.readdirSync(v1Dir), ['sprints.json'], 'reading a v1 file creates no backup');

      // First write upgrades to version 2 and backs up the v1 bytes once with mode 0600.
      const updated = await v1Store.patch('2026-11-02', { capacity: null });
      assert.equal(updated.capacity, null);
      const upgraded = JSON.parse(fs.readFileSync(v1File, 'utf8'));
      assert.equal(upgraded.version, 2, 'first write produces a version-2 file');
      assert.deepEqual(fs.readdirSync(v1Dir).sort(), ['sprints.json', 'sprints.v1.json']);
      assert.deepEqual(fs.readFileSync(backupFile), v1Raw, 'sprints.v1.json is byte for byte the old file');
      assert.equal(fs.statSync(backupFile).mode & 0o777, 0o600, 'sprints.v1.json has mode 0600');

      // Pinned v1 reader refuses the version-2 file by name and accepts the backup.
      assert.throws(
        () => pinnedV1Reader(v1File),
        (e) => e.message.includes(v1File),
        'pinned old reader refuses the version-2 file by name',
      );
      const fromBackup = pinnedV1Reader(backupFile);
      assert.deepEqual(fromBackup.map((s) => [s.id, s.capacity]), [['2026-11-02', 20], ['2026-11-16', 0]]);

      // A second write leaves the backup untouched byte for byte.
      await v1Store.create({ ...good, start: '2026-12-07', end: '2026-12-13', capacity: null });
      assert.deepEqual(fs.readFileSync(backupFile), v1Raw, 'subsequent writes leave sprints.v1.json byte for byte');
    } finally {
      process.umask(prevUmask);
    }
  }

  // 2. An existing backup is left byte for byte and the write goes on.
  {
    const exDir = tmpDir();
    const exFile = path.join(exDir, 'sprints.json');
    const exBackup = path.join(exDir, 'sprints.v1.json');
    const sentinel = Buffer.from('{"sentinel":"keep-me","version":1,"sprints":[]}\n', 'utf8');
    fs.writeFileSync(exBackup, sentinel, { mode: 0o600 });
    fs.writeFileSync(exFile, JSON.stringify({ version: 1, sprints: [makeRecord('2026-11-02', 15)] }));
    const exStore = createSprintStore(exFile);
    await exStore.patch('2026-11-02', { capacity: null });
    const after = JSON.parse(fs.readFileSync(exFile, 'utf8'));
    assert.equal(after.version, 2, 'write goes on when a backup already exists');
    assert.equal(after.sprints[0].capacity, null);
    assert.deepEqual(fs.readFileSync(exBackup), sentinel, 'existing backup is left byte for byte');
  }

  // 3. Version-2 file with null and 0 capacities: read accurately, 0 stays 0, no backup made on write.
  {
    const v2Dir = tmpDir();
    const v2File = path.join(v2Dir, 'sprints.json');
    fs.writeFileSync(
      v2File,
      JSON.stringify({ version: 2, sprints: [makeRecord('2026-11-02', null), makeRecord('2026-11-16', 0)] }, null, 2),
    );
    const v2Store = createSprintStore(v2File);
    const listed = await v2Store.list();
    assert.equal(listed[0].capacity, null, 'v2 null capacity is read as null');
    assert.equal(listed[1].capacity, 0, 'v2 zero capacity is read as 0');
    assert.throws(() => pinnedV1Reader(v2File), (e) => e.message.includes(v2File), 'pinned old reader refuses v2 file by name');

    // Writes on an already-v2 file create no backup.
    const toZero = await v2Store.patch('2026-11-02', { capacity: 0 });
    assert.equal(toZero.capacity, 0);
    const toNull = await v2Store.patch('2026-11-16', { capacity: null });
    assert.equal(toNull.capacity, null);
    const createdNull = await v2Store.create({ ...good, start: '2026-12-07', end: '2026-12-13', capacity: null });
    assert.equal(createdNull.capacity, null);
    const createdZero = await v2Store.create({ ...good, start: '2026-12-14', end: '2026-12-20', capacity: 0 });
    assert.equal(createdZero.capacity, 0, 'creating with capacity 0 keeps 0 instead of null');
    assert.equal((await v2Store.get('2026-12-14')).capacity, 0);
    assert.deepEqual(fs.readdirSync(v2Dir), ['sprints.json'], 'no backup is made for a file already at version 2');
  }

  // 4. Failure injected before the rename leaves the version-1 file byte for byte.
  {
    const failDir = tmpDir();
    const failFile = path.join(failDir, 'sprints.json');
    const failBackup = path.join(failDir, 'sprints.v1.json');
    const v1Raw = Buffer.from(`${JSON.stringify({ version: 1, sprints: [makeRecord('2026-11-02', 25)] })}\n`, 'utf8');
    fs.writeFileSync(failFile, v1Raw);

    let backupExistedBeforeRename = false;
    const realFs = require('node:fs');
    const failingRenameStore = load('sprints', {
      ...realFs,
      renameSync: () => {
        backupExistedBeforeRename = realFs.existsSync(failBackup);
        throw new Error('injected rename failure');
      },
    }).createSprintStore(failFile);

    await rejects(failingRenameStore.patch('2026-11-02', { capacity: null }), (e) => {
      assert.equal(e.message, 'injected rename failure');
    });
    assert.equal(backupExistedBeforeRename, true, 'backup is written before the version-2 file is renamed into place');
    assert.deepEqual(fs.readFileSync(failFile), v1Raw, 'failure before rename leaves the version-1 file byte for byte');
    assert.deepEqual(fs.readFileSync(failBackup), v1Raw, 'the backup written before rename matches the v1 file');
    assert.deepEqual(fs.readdirSync(failDir).sort(), ['sprints.json', 'sprints.v1.json'], 'temp file is cleaned up on rename failure');
  }
  {
    // Failure while creating the backup itself aborts before rename and leaves v1 byte for byte.
    const failDir = tmpDir();
    const failFile = path.join(failDir, 'sprints.json');
    const failBackup = path.join(failDir, 'sprints.v1.json');
    const v1Raw = Buffer.from(`${JSON.stringify({ version: 1, sprints: [makeRecord('2026-11-02', 25)] })}\n`, 'utf8');
    fs.writeFileSync(failFile, v1Raw);

    let renameCalled = false;
    const realFs = require('node:fs');
    const failingBackupStore = load('sprints', {
      ...realFs,
      writeFileSync: (target, data, opts) => {
        if (target === failBackup) {
          // The disk fills part way through: the file exists, holding the first bytes only.
          realFs.writeFileSync(target, data.subarray(0, 10), opts);
          const err = new Error('injected backup failure');
          err.code = 'ENOSPC';
          throw err;
        }
        return realFs.writeFileSync(target, data, opts);
      },
      renameSync: (...args) => {
        renameCalled = true;
        return realFs.renameSync(...args);
      },
    }).createSprintStore(failFile);

    await rejects(failingBackupStore.patch('2026-11-02', { capacity: null }), (e) => {
      assert.equal(e.message, 'injected backup failure');
    });
    assert.equal(renameCalled, false, 'rename is not called when backup creation fails');
    assert.deepEqual(fs.readFileSync(failFile), v1Raw, 'version-1 file is untouched when backup fails');
    assert.deepEqual(fs.readdirSync(failDir), ['sprints.json'], 'temp file and partial backup are removed when backup fails');
    // The next write, with room on the disk, makes the backup whole.
    await load('sprints').createSprintStore(failFile).patch('2026-11-02', { capacity: null });
    assert.deepEqual(fs.readFileSync(failBackup), v1Raw, 'backup written after a failed attempt is the whole version-1 file');
  }
} finally {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
}
console.log('PASS (unit): size and label helpers, schemas, store round trip, ordering, no cache, concurrent creates, damaged file');

// ---------------------------------------------------------------- server half
const base = process.env.SCOTTY_TEST_URL;
if (!base) {
  console.log('SKIP server half: SCOTTY_TEST_URL is not set');
  process.exit(0);
}
const json = { 'Content-Type': 'application/json' };
const call = async (method, url, body, headers = {}) => {
  const res = await fetch(`${base}${url}`, { method, headers: { ...json, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const RO = { Cookie: 'scotty-viewer-mode=read-only' };

// The server's config directory, read from the environment of the process that listens.
const port = new URL(base).port;
const pid = /pid=(\d+)/.exec(execFileSync('ss', ['-ltnpH', `sport = :${port}`], { encoding: 'utf8' }))?.[1];
assert.ok(pid, `no process listens on port ${port}`);
const cfgHome = fs.readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').find((e) => e.startsWith('XDG_CONFIG_HOME='))?.slice(16);
assert.ok(cfgHome && cfgHome.startsWith(os.tmpdir()), `the server uses a throwaway config directory: ${cfgHome}`);
const serverFile = path.join(cfgHome, 'houston', 'sprints.json');
const serverStore = createSprintStore(serverFile);

{
  const first = await call('POST', '/api/sprints', { ...good, start: '2026-11-23' });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(first.body.id, '2026-11-23');
  assert.equal(first.body.state, 'planned');
  await call('POST', '/api/sprints', { ...good, name: 'Earlier', start: '2026-11-09', end: '2026-11-20' });
  const listed = await call('GET', '/api/sprints');
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.body.sprints.map((s) => s.start), ['2026-11-09', '2026-11-23'], 'ordered by start');

  const dup = await call('POST', '/api/sprints', good);
  assert.equal(dup.status, 409);
  assert.equal(dup.body.code, 'sprint_exists');
  for (const body of [{ ...good, start: '2026-02-30' }, { ...good, end: '2026-11-01', start: '2026-11-24' }, { ...good, extra: 1 }, { ...good, name: '' }]) {
    const res = await call('POST', '/api/sprints', body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.code, 'invalid_input');
  }
  const notJson = await fetch(`${base}/api/sprints`, { method: 'POST', headers: json, body: '{nope' });
  assert.equal(notJson.status, 400);

  const one = await call('GET', '/api/sprints/2026-11-23');
  assert.equal(one.status, 200);
  assert.equal(one.body.name, good.name);

  const patched = await call('PATCH', '/api/sprints/2026-11-23', { capacity: 30 });
  assert.equal(patched.status, 200);
  assert.deepEqual({ ...patched.body, capacity: 0 }, { ...first.body, capacity: 0 }, 'only the capacity changed');
  assert.equal(patched.body.capacity, 30);
  for (const body of [{ start: '2026-11-24' }, { id: 'x' }, { state: 'closed' }, { nope: 1 }, {}, { end: '2026-11-01' }]) {
    const res = await call('PATCH', '/api/sprints/2026-11-23', body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.code, 'invalid_input');
  }
  assert.equal((await call('GET', '/api/sprints/2026-11-23')).body.capacity, 30, 'refused patches changed nothing');

  for (const method of ['GET', 'PATCH', 'DELETE']) {
    const res = await call(method, '/api/sprints/1999-01-01', method === 'PATCH' ? { capacity: 1 } : undefined);
    assert.equal(res.status, 404, method);
    assert.equal(res.body.code, 'unknown_sprint');
  }

  // A closed sprint: the state is set through the store on the server's own file.
  await serverStore.mutate('2026-11-09', (s) => ({ ...s, state: 'closed', closedAt: new Date().toISOString() }));
  const edit = await call('PATCH', '/api/sprints/2026-11-09', { capacity: 1 });
  assert.equal(edit.status, 409);
  assert.equal(edit.body.code, 'sprint_not_editable');
  const del = await call('DELETE', '/api/sprints/2026-11-09');
  assert.equal(del.status, 409);
  assert.equal(del.body.code, 'sprint_not_deletable');

  // The read-only cookie refuses writes on both routes and changes nothing.
  const before = fs.readFileSync(serverFile, 'utf8');
  for (const [method, url, body] of [
    ['POST', '/api/sprints', { ...good, start: '2030-01-07', end: '2030-01-13' }],
    ['PATCH', '/api/sprints/2026-11-23', { capacity: 1 }],
    ['DELETE', '/api/sprints/2026-11-23'],
  ]) {
    const res = await call(method, url, body, RO);
    assert.equal(res.status, 403, `${method} ${url}`);
    assert.equal(res.body.code, 'read_only');
  }
  assert.equal(fs.readFileSync(serverFile, 'utf8'), before, 'the refused writes changed nothing');
  assert.equal((await call('GET', '/api/sprints', undefined, RO)).status, 200);
  assert.equal((await call('GET', '/api/sprints/2026-11-23', undefined, RO)).status, 200);
  assert.equal((await call('DELETE', '/api/sprints/2026-11-23', undefined, { Cookie: 'scotty-viewer-mode=editing' })).status, 200, 'editing mode may delete');

  const gone = await call('GET', '/api/sprints');
  assert.deepEqual(gone.body.sprints.map((s) => s.start), ['2026-11-09'], 'delete removed the planned sprint');

  // Optional capacity over HTTP: null and 0 create, patch, and persist as version 2.
  const noLimit = await call('POST', '/api/sprints', { name: 'No limit', start: '2026-12-07', end: '2026-12-13', capacity: null });
  assert.equal(noLimit.status, 201, JSON.stringify(noLimit.body));
  assert.equal(noLimit.body.capacity, null);
  const zeroLimit = await call('POST', '/api/sprints', { name: 'Zero limit', start: '2026-12-14', end: '2026-12-20', capacity: 0 });
  assert.equal(zeroLimit.status, 201, JSON.stringify(zeroLimit.body));
  assert.equal(zeroLimit.body.capacity, 0);
  const cleared = await call('PATCH', '/api/sprints/2026-12-14', { capacity: null });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.capacity, null);
  const restoredZero = await call('PATCH', '/api/sprints/2026-12-14', { capacity: 0 });
  assert.equal(restoredZero.status, 200);
  assert.equal(restoredZero.body.capacity, 0);
  const serverDisk = JSON.parse(fs.readFileSync(serverFile, 'utf8'));
  assert.equal(serverDisk.version, 2, 'server writes version 2');
  const serverBackup = path.join(path.dirname(serverFile), 'sprints.v1.json');
  assert.equal(fs.existsSync(serverBackup), false, 'starting from a missing file leaves no v1 backup');

  // Version-1 file upgraded via the HTTP route produces version 2 and sprints.v1.json (0600).
  const v1ServerRaw = Buffer.from(
    `${JSON.stringify({
      version: 1,
      sprints: [{
        id: '2026-11-02', name: 'Legacy', start: '2026-11-02', end: '2026-11-08', capacity: 10,
        state: 'planned', createdAt: '2026-11-01T00:00:00.000Z', startedAt: null, closedAt: null,
        planned: null, unreadableAtStart: [], summary: null, pending: [],
      }],
    })}\n`,
    'utf8',
  );
  fs.writeFileSync(serverFile, v1ServerRaw);
  const v1Get = await call('GET', '/api/sprints/2026-11-02');
  assert.equal(v1Get.status, 200);
  assert.equal(v1Get.body.capacity, 10);
  assert.equal(fs.existsSync(serverBackup), false, 'GET on a v1 file creates no backup');
  const v1Patch = await call('PATCH', '/api/sprints/2026-11-02', { capacity: null });
  assert.equal(v1Patch.status, 200);
  assert.equal(v1Patch.body.capacity, null);
  assert.equal(JSON.parse(fs.readFileSync(serverFile, 'utf8')).version, 2);
  assert.deepEqual(fs.readFileSync(serverBackup), v1ServerRaw, 'HTTP upgrade backs up v1 byte for byte');
  assert.equal(fs.statSync(serverBackup).mode & 0o777, 0o600, 'HTTP upgrade backup has mode 0600');
  assert.throws(() => pinnedV1Reader(serverFile), (e) => e.message.includes(serverFile));
  assert.equal(pinnedV1Reader(serverBackup)[0].capacity, 10);
  fs.rmSync(serverBackup, { force: true });

  // A damaged file is a 500 that names the file, on every route, and is not rewritten.
  fs.writeFileSync(serverFile, '{not json');
  for (const [method, url, body] of [
    ['GET', '/api/sprints'], ['POST', '/api/sprints', good], ['GET', '/api/sprints/2026-11-23'],
    ['PATCH', '/api/sprints/2026-11-23', { capacity: 1 }], ['DELETE', '/api/sprints/2026-11-23'],
  ]) {
    const res = await call(method, url, body);
    assert.equal(res.status, 500, `${method} ${url}`);
    assert.equal(res.body.code, 'sprints_file_invalid');
    assert.ok(res.body.error.includes(serverFile), res.body.error);
  }
  assert.equal(fs.readFileSync(serverFile, 'utf8'), '{not json');
  fs.rmSync(serverFile);

  // UI verification against the real server for the four components with null and 0 capacities.
  // Uses a throwaway br tracker under os.tmpdir() so every route answers natively with no mocks.
  const { chromium } = await import('playwright');
  const BR = process.env.BR_BIN || 'br';
  const brDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sprints-ui-'));
  const br = (args) => execFileSync(BR, args, { cwd: brDir, encoding: 'utf8' });
  let projectId;
  const browser = await chromium.launch();
  try {
    execFileSync('git', ['init', '-q'], { cwd: brDir });
    br(['init', '--prefix', 'sp']);
    const nullStart = '2031-04-07';
    const zeroStart = '2031-04-14';
    const bNull = JSON.parse(br(['create', 'Null cap bead', '--json'])).id;
    br(['label', 'add', bNull, `sprint:${nullStart}`]);
    br(['label', 'add', bNull, 'size:L']);
    const bZero = JSON.parse(br(['create', 'Zero cap bead', '--json'])).id;
    br(['label', 'add', bZero, `sprint:${zeroStart}`]);
    br(['label', 'add', bZero, 'size:L']);

    const added = await call('POST', '/api/projects', { path: brDir });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    projectId = added.body.id;

    assert.equal((await call('POST', '/api/sprints', { name: 'Unlimited', start: nullStart, end: '2031-04-13', capacity: null })).status, 201);
    assert.equal((await call('POST', '/api/sprints', { name: 'Zero cap', start: zeroStart, end: '2031-04-20', capacity: 0 })).status, 201);

    const context = await browser.newContext({ viewport: { width: 1300, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);

    // 1. SprintsShell (/sprints): null shows points without denominator or bar; 0 keeps 3 / 0 points and bar.
    await page.goto(`${base}/sprints`);
    const nullRow = page.locator(`[data-sprint-id="${nullStart}"]`);
    const zeroRow = page.locator(`[data-sprint-id="${zeroStart}"]`);
    await nullRow.getByText('3 points').waitFor();
    await zeroRow.getByText('3 / 0 points').waitFor();
    const nullRowText = await nullRow.innerText();
    assert.ok(!nullRowText.includes('/'), `null capacity row has no denominator: ${nullRowText}`);
    assert.ok(!nullRowText.includes('null'), `null capacity row never prints null: ${nullRowText}`);
    assert.ok(!nullRowText.includes('over capacity'), `null capacity row is never over capacity: ${nullRowText}`);
    assert.equal(await nullRow.locator('[class*="bg-[var(--surface-3)]"]').count(), 0, 'null capacity row has no bar');
    assert.equal(await zeroRow.locator('[class*="bg-[var(--surface-3)]"]').count(), 1, 'zero capacity row keeps its bar');

    // 2. SprintForm: editing a null-capacity sprint shows an empty input; clearing a numeric capacity saves null.
    await page.getByRole('button', { name: 'Edit Unlimited' }).click();
    const dlg = page.getByRole('dialog');
    await dlg.waitFor();
    assert.equal(await dlg.getByLabel('Capacity').inputValue(), '', 'null capacity opens as empty input, not "null"');
    await dlg.getByRole('button', { name: 'Cancel' }).click();
    await dlg.waitFor({ state: 'hidden' });

    await page.getByRole('button', { name: 'Edit Zero cap' }).click();
    await dlg.waitFor();
    assert.equal(await dlg.getByLabel('Capacity').inputValue(), '0', 'zero capacity opens as "0"');
    await dlg.getByLabel('Capacity').fill('');
    await dlg.getByRole('button', { name: 'Save' }).click();
    await dlg.waitFor({ state: 'hidden' });
    assert.equal((await call('GET', `/api/sprints/${zeroStart}`)).body.capacity, null, 'clearing capacity saves null');
    // Restore 0 for the remaining checks.
    assert.equal((await call('PATCH', `/api/sprints/${zeroStart}`, { capacity: 0 })).status, 200);

    // 3. CapacityBar (/sprints/<id>): null shows no denominator, no bar, never "over capacity"; 0 shows 3 / 0 and 3 over capacity.
    await page.goto(`${base}/sprints/${nullStart}`);
    const capBar = page.getByTestId('capacity-bar');
    await capBar.getByText('3 points').waitFor();
    const nullBarText = await capBar.innerText();
    assert.ok(!nullBarText.includes('/'), `CapacityBar with null has no denominator: ${nullBarText}`);
    assert.ok(!nullBarText.includes('null'), `CapacityBar with null never prints null: ${nullBarText}`);
    assert.ok(!nullBarText.includes('over capacity'), `CapacityBar with null is never over capacity: ${nullBarText}`);
    assert.equal(await capBar.locator('[class*="bg-[var(--surface-3)]"]').count(), 0, 'CapacityBar with null has no bar');

    await page.goto(`${base}/sprints/${zeroStart}`);
    await capBar.getByText('3 / 0 points').waitFor();
    assert.match(await capBar.innerText(), /3 over capacity/, 'CapacityBar with 0 stays a limit of zero');
    assert.equal(await capBar.locator('[class*="bg-[var(--surface-3)]"]').count(), 1, 'CapacityBar with 0 keeps its bar');

    // 4. SprintBoardBar (/all?label=sprint:<id>&done=all): null has no denominator; 0 shows 3 / 0 points.
    await page.goto(`${base}/all?label=sprint%3A${nullStart}&done=all`);
    await page.locator(`[data-keyboard-bead-id="${projectId}:${bNull}"]`).waitFor();
    const boardBar = page.getByTestId('sprint-board-bar');
    if ((await boardBar.count()) > 0) {
      await boardBar.getByText('3 points').waitFor();
      const boardText = await boardBar.innerText();
      assert.ok(!boardText.includes('/'), `SprintBoardBar with null has no denominator: ${boardText}`);
      assert.ok(!boardText.includes('null'), `SprintBoardBar with null never prints null: ${boardText}`);
      assert.ok(!boardText.includes('over capacity'), `SprintBoardBar with null is never over capacity: ${boardText}`);

      await page.goto(`${base}/all?label=sprint%3A${zeroStart}&done=all`);
      await page.locator(`[data-keyboard-bead-id="${projectId}:${bZero}"]`).waitFor();
      await boardBar.getByText('3 / 0 points').waitFor();
    }

    await context.close();
  } finally {
    await browser.close();
    if (projectId) await call('DELETE', `/api/projects/${projectId}`).catch(() => {});
    fs.rmSync(serverFile, { force: true });
    fs.rmSync(path.join(path.dirname(serverFile), 'sprints.v1.json'), { force: true });
    fs.rmSync(brDir, { recursive: true, force: true });
  }
}
console.log('PASS (server): create, list order, conflicts, validation, 404s, closed sprint, read-only guard, optional capacity, v1 upgrade, damaged file, null-capacity UI');
