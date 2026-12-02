// Pure unit tests for lib/config-values.ts, without a build or a server.
//
// The renewal command (workRenewCommand) is also followed into lib/config.ts:
// one child process per case loads it against a throwaway config directory,
// so an absent key, a valid one, an invalid one and a write are each read
// from a fresh cache.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const loaded = {};
function load(name) {
  if (loaded[name]) return loaded[name];
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(new URL(`../lib/${name}.ts`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const req = (id) => {
    if (id === 'server-only') return {};
    return id.startsWith('./') ? load(id.slice(2)) : require(id);
  };
  vm.runInNewContext(code, { exports, require: req, structuredClone, Date, process, console, URL }, { filename: name });
  return (loaded[name] = exports);
}

const {
  checkSnapshotPath,
  checkServiceNowHost,
  checkGithubOrg,
  checkGithubOrgs,
  checkPipelineRepo,
  checkTicketNumber,
  checkObsidianVault,
  checkWorkDashboardToken,
  checkWorkRenewCommand,
} = load('config-values');

const RENEW_KEY = 'workRenewCommand';
const RENEW = 'renew-session --profile example';

// Child entry: re-executes this script with SCOTTY_RENEW_CHILD set, against
// the throwaway XDG_CONFIG_HOME the parent made for the case.
if (process.env.SCOTTY_RENEW_CHILD) {
  const config = load('config');
  const cfgFile = path.join(process.env.XDG_CONFIG_HOME, 'houston', 'config.json');
  const onDisk = () => JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  const which = process.env.SCOTTY_RENEW_CHILD;
  assert.ok(config.PUBLIC_CONFIG_KEYS.includes(RENEW_KEY), 'the renewal command is a public key');
  if (which === 'renew-absent') {
    const cfg = config.getConfig();
    assert.ok(!Object.hasOwn(cfg, RENEW_KEY), 'absent by default: no renewal command in the config');
    assert.ok(!Object.hasOwn(config.publicConfig(cfg), RENEW_KEY), 'absent by default: none in the projection');
  } else if (which === 'renew-valid') {
    const cfg = config.getConfig();
    assert.equal(cfg[RENEW_KEY], RENEW, 'a valid command on disk is read, trimmed');
    assert.equal(config.publicConfig(cfg)[RENEW_KEY], RENEW, 'the projection carries the command');
    config.saveConfig({ pollIntervalMs: 15000 });
    assert.equal(onDisk()[RENEW_KEY], RENEW, 'an unrelated write keeps the command on disk');
    assert.throws(
      () => config.saveConfig({ [RENEW_KEY]: 'r'.repeat(201) }),
      (error) => error.code === 'invalid_config',
      'a write of 201 characters is refused with invalid_config',
    );
    assert.equal(config.getConfig()[RENEW_KEY], RENEW, 'the refused write changes nothing');
    config.saveConfig({ [RENEW_KEY]: '  r'.padEnd(202, 'r') });
    assert.equal(config.getConfig()[RENEW_KEY], 'r'.repeat(200), 'a write is stored trimmed');
    config.saveConfig({ [RENEW_KEY]: null });
    assert.ok(!Object.hasOwn(config.getConfig(), RENEW_KEY), 'null clears the command');
    assert.ok(!Object.hasOwn(onDisk(), RENEW_KEY), 'null clears it on disk');
  } else if (which === 'renew-invalid') {
    for (const cfg of [config.getConfig(), config.getConfig()]) {
      assert.ok(!Object.hasOwn(cfg, RENEW_KEY), 'an invalid command on disk is left out');
      assert.equal(cfg.pollIntervalMs, 30000, 'the keys beside it are kept');
    }
  } else {
    throw new Error(`unknown child case ${which}`);
  }
  process.exit(0);
}

function accepts(result, expectedValue, label) {
  assert.equal(result.ok, true, `${label} is accepted`);
  assert.deepEqual(result.value, expectedValue, `${label} round-trips`);
}

function refuses(result, label) {
  assert.equal(result.ok, false, `${label} is refused`);
  assert.ok(typeof result.reason === 'string' && result.reason.length > 0, `${label} carries a reason`);
}

// snapshotPath: accepted.
accepts(checkSnapshotPath('/snapshots/chain.json'), '/snapshots/chain.json', 'absolute snapshot path');

// snapshotPath: refused per rule.
refuses(checkSnapshotPath('snapshots/chain.json'), 'relative snapshot path');
refuses(checkSnapshotPath(' /snapshots/chain.json '), 'snapshot path with surrounding spaces');
refuses(checkSnapshotPath('/snap\0.json'), 'snapshot path containing a NUL');

// serviceNowHost: accepted, including one-character labels.
accepts(checkServiceNowHost('example.com'), 'example.com', 'bare host');
accepts(checkServiceNowHost('a.co'), 'a.co', 'one-character labels');

// serviceNowHost: refused per rule.
refuses(checkServiceNowHost('https://example.com'), 'host with scheme');
refuses(checkServiceNowHost('example.com:443'), 'host with port');
refuses(checkServiceNowHost('Example.com'), 'uppercase host');
refuses(checkServiceNowHost('user@example.com'), 'host with user information');
refuses(checkServiceNowHost('.example.com'), 'host with leading dot');
refuses(checkServiceNowHost('a..b'), 'host with empty label');
refuses(checkServiceNowHost('-bad.com'), 'host with leading hyphen');
refuses(checkServiceNowHost('bad-.com'), 'host with trailing hyphen');
refuses(checkServiceNowHost('localhost'), 'single-label host');
refuses(checkServiceNowHost('127.0.0.1'), 'IPv4 literal');

// githubOrgs: accepted, including a one-character owner and an empty list.
accepts(checkGithubOrg('a'), 'a', 'one-character owner');
accepts(checkGithubOrgs(['a']), ['a'], 'single owner list');
{
  const result = checkGithubOrgs([]);
  assert.equal(result.ok, true, 'empty list is accepted');
  assert.deepEqual(result.value, [], 'empty list round-trips');
}
{
  const result = checkGithubOrgs(['org-a', 'a']);
  assert.equal(result.ok, true, 'owner list is accepted');
  assert.deepEqual(result.value, ['org-a', 'a'], 'owner list round-trips');
}
// The stored list is a copy of the patch's list.
{
  const patch = ['org-a'];
  const result = checkGithubOrgs(patch);
  assert.equal(result.ok, true, 'copy check is accepted');
  patch.push('evil');
  assert.deepEqual(result.value, ['org-a'], 'stored list is a copy');
}

// githubOrgs: refused per rule, whole rather than filtered.
refuses(checkGithubOrgs(['Org-A']), 'uppercase owner in the list');
refuses(checkGithubOrgs(['-org']), 'leading-hyphen owner in the list');
refuses(checkGithubOrgs(['org-']), 'trailing-hyphen owner in the list');
refuses(checkGithubOrgs('org-a'), 'non-list githubOrgs');
refuses(checkGithubOrgs(['org-a', 'Bad!']), 'list with one invalid entry');

// pipelineRepo: accepted.
accepts(checkPipelineRepo('org/repo-a'), 'org/repo-a', 'pipeline repository');
accepts(checkPipelineRepo('a/b'), 'a/b', 'one-character pipeline repository');

// pipelineRepo: refused per rule.
refuses(checkPipelineRepo('org/..'), 'repository parent reference');
refuses(checkPipelineRepo('org/.'), 'repository self reference');
refuses(checkPipelineRepo('org/repo-a/extra'), 'repository with a third segment');
refuses(checkPipelineRepo('org'), 'repository without a name');
refuses(checkPipelineRepo('Org/repo-a'), 'uppercase repository owner');
refuses(checkPipelineRepo('org/Repo-A'), 'uppercase repository name');

// ticket-number shape: accepted.
accepts(checkTicketNumber('CHG00000001'), 'CHG00000001', 'change number');
accepts(checkTicketNumber('A1'), 'A1', 'minimal ticket number');

// ticket-number shape: refused per rule.
refuses(checkTicketNumber('chg1'), 'lowercase ticket prefix');
refuses(checkTicketNumber('CHG'), 'ticket prefix without digits');
refuses(checkTicketNumber('1'), 'ticket digits without prefix');
refuses(checkTicketNumber('CHG1?x=1'), 'ticket number with extra characters');
refuses(checkTicketNumber('ABCDEFGHIJKLM1'), '13-letter ticket prefix');
refuses(checkTicketNumber(`A${'0'.repeat(21)}`), '21-digit ticket suffix');

// obsidianVault: accepted, stored trimmed.
accepts(checkObsidianVault('Work Notes'), 'Work Notes', 'vault name with a space');
accepts(checkObsidianVault('notas — implementação'), 'notas — implementação', 'vault name outside ASCII');
accepts(checkObsidianVault('  Work Notes \n'), 'Work Notes', 'vault name with surrounding whitespace');

// obsidianVault: refused per rule.
refuses(checkObsidianVault(''), 'empty vault name');
refuses(checkObsidianVault('   '), 'blank vault name');
refuses(checkObsidianVault('Work\tNotes'), 'vault name containing a tab');
refuses(checkObsidianVault('Work\0'), 'vault name ending in a NUL');
refuses(checkObsidianVault('Work\x7fNotes'), 'vault name containing a DEL');
refuses(checkObsidianVault(42), 'numeric vault name');
refuses(checkObsidianVault(null), 'null vault name');
refuses(checkObsidianVault(['Work']), 'vault name in a list');

// workDashboardToken: accepted at both lengths and both ends of the range.
accepts(checkWorkDashboardToken('a'.repeat(16)), 'a'.repeat(16), '16-character token');
accepts(checkWorkDashboardToken('a'.repeat(256)), 'a'.repeat(256), '256-character token');
accepts(checkWorkDashboardToken(`!${'x'.repeat(14)}~`), `!${'x'.repeat(14)}~`, 'token from ! to ~');

// workDashboardToken: refused per rule, and no reason quotes the value.
function refusesToken(value, label) {
  const result = checkWorkDashboardToken(value);
  refuses(result, label);
  if (typeof value === 'string' && value.trim() !== '') {
    assert.ok(!result.reason.includes(value.trim()), `${label}: the reason does not quote the value`);
  }
}
refusesToken('t'.repeat(15), '15-character token');
refusesToken('t'.repeat(257), '257-character token');
refusesToken(`token-with a-space-${'t'.repeat(8)}`, 'token holding a space');
refusesToken(` ${'t'.repeat(20)}`, 'token with a leading space');
refusesToken(`${'t'.repeat(20)}\t`, 'token ending in a tab');
refusesToken(`${'t'.repeat(20)}\n`, 'token ending in a newline');
refusesToken(`${'t'.repeat(10)}\x7f${'t'.repeat(10)}`, 'token holding a DEL');
refusesToken(`${'t'.repeat(10)}é${'t'.repeat(10)}`, 'token outside ASCII');
refusesToken('', 'empty token');
refusesToken(1234567890123456, 'numeric token');
refusesToken(null, 'null token');

// workRenewCommand: accepted up to 200 characters, stored trimmed.
accepts(checkWorkRenewCommand(RENEW), RENEW, 'renewal command');
accepts(checkWorkRenewCommand(`  ${RENEW} `), RENEW, 'renewal command with surrounding spaces');
accepts(checkWorkRenewCommand('r'.repeat(200)), 'r'.repeat(200), '200-character renewal command');
accepts(checkWorkRenewCommand('ç'.repeat(200)), 'ç'.repeat(200), '200 accented characters');
accepts(checkWorkRenewCommand('\u{1D11E}'.repeat(200)), '\u{1D11E}'.repeat(200), '200 characters outside the BMP count as 200');

// workRenewCommand: too long, a control character, absent.
refuses(checkWorkRenewCommand('r'.repeat(201)), '201-character renewal command');
refuses(checkWorkRenewCommand('ç'.repeat(201)), '201 accented characters');
refuses(checkWorkRenewCommand('renew-session\n--profile example'), 'renewal command holding a line break');
refuses(checkWorkRenewCommand(`${RENEW}\n`), 'renewal command ending in a line break');
refuses(checkWorkRenewCommand('renew-session\t--profile'), 'renewal command holding a tab');
refuses(checkWorkRenewCommand('renew-session \u001b[31m'), 'renewal command holding an escape');
refuses(checkWorkRenewCommand('renew\u007fsession'), 'renewal command holding a DEL');
refuses(checkWorkRenewCommand('renew\u0085session'), 'renewal command holding a C1 control');
refuses(checkWorkRenewCommand(''), 'empty renewal command');
refuses(checkWorkRenewCommand('   '), 'blank renewal command');
refuses(checkWorkRenewCommand(undefined), 'absent renewal command');
refuses(checkWorkRenewCommand(null), 'null renewal command');
refuses(checkWorkRenewCommand(42), 'numeric renewal command');

// workRenewCommand in lib/config.ts: absent by default, read, projected, written, cleared.
{
  const scriptPath = fileURLToPath(import.meta.url);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'scotty-renew-'));
  const warned = (stderr) => stderr.split(`[houston] config: ${RENEW_KEY} ignored:`).length - 1;
  const runCase = (name, onDisk) => {
    const xdg = fs.mkdtempSync(path.join(scratch, 'xdg-'));
    fs.mkdirSync(path.join(xdg, 'houston'), { recursive: true });
    fs.writeFileSync(path.join(xdg, 'houston', 'config.json'), JSON.stringify(onDisk));
    const work = fs.mkdtempSync(path.join(scratch, 'work-'));
    const env = {
      ...process.env,
      XDG_CONFIG_HOME: xdg,
      SCOTTY_RENEW_CHILD: name,
      GIT_CONFIG_GLOBAL: path.join(scratch, 'no-global'),
      GIT_CONFIG_NOSYSTEM: '1',
    };
    delete env.BEADS_REPO;
    const res = spawnSync(process.execPath, [scriptPath], { cwd: work, env, encoding: 'utf8' });
    assert.equal(res.status, 0, `${name} exited ${res.status}: stdout=${res.stdout} stderr=${res.stderr}`);
    return res;
  };
  try {
    assert.equal(warned(runCase('renew-absent', { projects: [], pollIntervalMs: 30000 }).stderr), 0, 'an absent command warns never');
    assert.equal(warned(runCase('renew-valid', { projects: [], pollIntervalMs: 30000, [RENEW_KEY]: ` ${RENEW}  ` }).stderr), 0, 'a valid command warns never');
    for (const value of ['r'.repeat(201), 'renew-session\n--profile example', '']) {
      const res = runCase('renew-invalid', { projects: [], pollIntervalMs: 30000, [RENEW_KEY]: value });
      assert.equal(warned(res.stderr), 1, `${JSON.stringify(value.slice(0, 20))} is ignored with one warning across two reads`);
    }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

console.log('PASS (unit): config value validators accept and refuse every rule, the collection token and the renewal command included');
