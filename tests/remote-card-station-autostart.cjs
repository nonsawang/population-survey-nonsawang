const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  STARTUP_FILE_NAME,
  generateStartupVbs,
  installAutostart,
  uninstallAutostart,
  getAutostartStatus,
} = require('../scripts/card-station-autostart.cjs');
const {
  writeLogLine,
  readStationJson,
} = require('../scripts/remote-card-station-launcher.cjs');

// 1. Syntax checks
for (const file of [
  'scripts/remote-card-station.cjs',
  'scripts/remote-card-station-launcher.cjs',
  'scripts/card-station-autostart.cjs',
]) {
  execFileSync(process.execPath, ['--check', file], {
    cwd: path.resolve(__dirname, '..'),
    stdio: 'pipe',
  });
}

// 2. VBScript generation & injection safety
const vbs = generateStartupVbs({
  projectRoot: 'C:\\Users\\demo\\population-survey-nonsawang',
  nodeExe: 'C:\\Program Files\\nodejs\\node.exe',
  launcherPath: 'C:\\Users\\demo\\population-survey-nonsawang\\scripts\\remote-card-station-launcher.cjs',
});
assert.ok(vbs.includes('shell.CurrentDirectory = "C:\\Users\\demo\\population-survey-nonsawang"'));
assert.ok(vbs.includes('shell.Run cmd, 0, False'));
assert.ok(vbs.includes('"""C:\\Program Files\\nodejs\\node.exe"" ""C:\\Users\\demo\\population-survey-nonsawang\\scripts\\remote-card-station-launcher.cjs"""'));

assert.throws(
  () =>
    generateStartupVbs({
      projectRoot: 'C:\\bad"path',
      nodeExe: 'C:\\node.exe',
      launcherPath: 'C:\\launcher.cjs',
    }),
  /UNSAFE_VBS_PATH_ROOT/
);
assert.throws(
  () =>
    generateStartupVbs({
      projectRoot: 'C:\\ok',
      nodeExe: 'C:\\node.exe\nMsgBox 1',
      launcherPath: 'C:\\launcher.cjs',
    }),
  /UNSAFE_VBS_PATH_NODE/
);

// 3. Isolated temp dir install / status / uninstall cycle
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'card-autostart-test-'));
const fakeStartup = path.join(tmpRoot, 'Startup');
const fakeProject = path.join(tmpRoot, 'project');
fs.mkdirSync(path.join(fakeProject, 'scripts'), { recursive: true });
fs.writeFileSync(
  path.join(fakeProject, '.env.sync'),
  `SUPABASE_URL=https://example.supabase.co\nSUPABASE_SERVICE_ROLE_KEY=sb_secret_${'a'.repeat(30)}\n`,
  'utf8'
);

try {
  let spawnCalls = 0;
  const fakeSpawn = () => {
    spawnCalls += 1;
    return { unref() {} };
  };

  const installed = installAutostart({
    projectRoot: fakeProject,
    startupDir: fakeStartup,
    nodeExe: 'C:\\Program Files\\nodejs\\node.exe',
    stationId: 'desk-1',
    label: 'จุดลงทะเบียน 1',
    ttlSeconds: 90,
    autoPush: true,
    startNow: true,
    spawnFn: fakeSpawn,
  });

  assert.equal(installed.installed, true);
  assert.equal(spawnCalls, 1);
  assert.equal(fs.existsSync(path.join(fakeStartup, STARTUP_FILE_NAME)), true);

  const cfg = readStationJson(installed.configPath);
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.stationId, 'desk-1');
  assert.equal(cfg.label, 'จุดลงทะเบียน 1');
  assert.equal(cfg.ttlSeconds, 90);
  assert.equal(cfg.autoPush, true);

  const status = getAutostartStatus({
    projectRoot: fakeProject,
    startupDir: fakeStartup,
  });
  assert.equal(status.installed, true);
  assert.equal(status.config.stationId, 'desk-1');

  // 4. Log rotation & non-PII check
  const logPath = path.join(fakeProject, 'lan-runtime', 'card-station.log');
  writeLogLine(logPath, 'first line ' + 'x'.repeat(200), 100);
  writeLogLine(logPath, 'second line', 100);
  assert.equal(fs.existsSync(`${logPath}.previous`), true);
  assert.ok(fs.readFileSync(logPath, 'utf8').includes('second line'));

  const statusWithLog = getAutostartStatus({
    projectRoot: fakeProject,
    startupDir: fakeStartup,
  });
  assert.equal(statusWithLog.recentLogs.length, 1);

  // 5. Uninstall removes startup file and disables config
  const removed = uninstallAutostart({
    projectRoot: fakeProject,
    startupDir: fakeStartup,
  });
  assert.equal(removed.uninstalled, true);
  assert.equal(removed.removedStartupFile, true);
  assert.equal(removed.disabledConfig, true);
  assert.equal(fs.existsSync(path.join(fakeStartup, STARTUP_FILE_NAME)), false);
  assert.equal(readStationJson(installed.configPath).enabled, false);

  console.log('PASS: remote card station autostart VBS safety, install/status/uninstall lifecycle, log rotation, and syntax checks');
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
