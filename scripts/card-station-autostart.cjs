#!/usr/bin/env node
// Zero-admin, ExecutionPolicy-free Windows auto-start manager for Remote Card Reader Station.
// Usage:
//   node scripts/card-station-autostart.cjs install [--station=desk-1] [--label="จุดลงทะเบียน 1"] [--ttl=90] [--no-auto-push] [--no-start]
//   node scripts/card-station-autostart.cjs status
//   node scripts/card-station-autostart.cjs start
//   node scripts/card-station-autostart.cjs stop
//   node scripts/card-station-autostart.cjs uninstall

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readEnvFile, validateStationConfig } = require('./remote-card-station.cjs');
const { isProcessAlive, readStationJson } = require('./remote-card-station-launcher.cjs');

const STARTUP_FILE_NAME = 'Nonsawang-RemoteCardStation.vbs';

function assertSafeVbsPath(value, label) {
  const s = String(value || '');
  if (!s || /["\r\n]/.test(s)) {
    throw new Error(`UNSAFE_VBS_PATH_${label}`);
  }
  return s;
}

function generateStartupVbs({ projectRoot, nodeExe, launcherPath }) {
  const safeRoot = assertSafeVbsPath(projectRoot, 'ROOT');
  const safeNode = assertSafeVbsPath(nodeExe, 'NODE');
  const safeLauncher = assertSafeVbsPath(launcherPath, 'LAUNCHER');

  const lines = [
    'Option Explicit',
    'Dim shell, cmd',
    'Set shell = CreateObject("WScript.Shell")',
    `shell.CurrentDirectory = "${safeRoot}"`,
    `cmd = """${safeNode}"" ""${safeLauncher}"""`,
    'shell.Run cmd, 0, False',
  ];
  return `${lines.join('\r\n')}\r\n`;
}

function writeVbsFile(filePath, content) {
  const text = String(content || '');
  if (/[^\x00-\x7F]/.test(text)) {
    const bom = Buffer.from([0xff, 0xfe]);
    const body = Buffer.from(text, 'utf16le');
    fs.writeFileSync(filePath, Buffer.concat([bom, body]));
  } else {
    fs.writeFileSync(filePath, text, 'utf8');
  }
}

function getDefaultStartupDir() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
}

function runtimePaths(projectRoot) {
  const runtimeDir = path.join(projectRoot, 'lan-runtime');
  return {
    runtimeDir,
    configPath: path.join(runtimeDir, 'card-station.json'),
    pidPath: path.join(runtimeDir, 'card-station.pid'),
    logPath: path.join(runtimeDir, 'card-station.log'),
    vbsCopyPath: path.join(runtimeDir, 'card-station-hidden.vbs'),
    launcherPath: path.join(projectRoot, 'scripts', 'remote-card-station-launcher.cjs'),
    envFile: path.join(projectRoot, '.env.sync'),
  };
}

function stopRunningInstance(pidPath) {
  if (!fs.existsSync(pidPath)) return { stopped: false, pid: null };
  const pid = Number(fs.readFileSync(pidPath, 'utf8').trim());
  if (!Number.isInteger(pid) || pid <= 0 || !isProcessAlive(pid)) {
    try {
      fs.unlinkSync(pidPath);
    } catch {
      // ignore
    }
    return { stopped: false, pid: null };
  }
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    return { stopped: false, pid };
  }
  return { stopped: true, pid };
}

function startHiddenLauncher({ projectRoot, vbsCopyPath, nodeExe, launcherPath, spawnFn = spawn }) {
  if (process.platform === 'win32' && fs.existsSync(vbsCopyPath)) {
    const child = spawnFn('wscript.exe', [vbsCopyPath], {
      cwd: projectRoot,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child?.unref?.();
    return { method: 'wscript' };
  }
  const child = spawnFn(nodeExe, [launcherPath], {
    cwd: projectRoot,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child?.unref?.();
  return { method: 'node' };
}

function installAutostart({
  projectRoot = path.resolve(__dirname, '..'),
  startupDir = getDefaultStartupDir(),
  nodeExe = process.execPath,
  stationId = '',
  label = '',
  agentUrl = 'http://127.0.0.1:8444',
  ttlSeconds = 90,
  pollMs = 800,
  autoPush = true,
  startNow = true,
  spawnFn = spawn,
} = {}) {
  const paths = runtimePaths(projectRoot);
  const fileCfg = readEnvFile(paths.envFile);
  const defaultHost = os.hostname().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40) || 'desk-1';
  const prevCfg = readStationJson(paths.configPath) || {};

  const resolvedStationId =
    stationId || prevCfg.stationId || fileCfg.REMOTE_CARD_STATION_ID || defaultHost;
  const resolvedLabel =
    label || prevCfg.label || fileCfg.REMOTE_CARD_STATION_LABEL || `จุดลงทะเบียน ${resolvedStationId}`;

  const validated = validateStationConfig({
    supabaseUrl: process.env.SUPABASE_URL || fileCfg.SUPABASE_URL || fileCfg.NEXT_PUBLIC_SUPABASE_URL,
    serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY || fileCfg.SUPABASE_SERVICE_ROLE_KEY,
    stationId: resolvedStationId,
    label: resolvedLabel,
    agentUrl: agentUrl || prevCfg.agentUrl || 'http://127.0.0.1:8444',
    ttlSeconds: ttlSeconds || prevCfg.ttlSeconds || 90,
    pollMs: pollMs || prevCfg.pollMs || 800,
    autoPush,
  });

  const savedConfig = {
    enabled: true,
    stationId: validated.stationId,
    label: validated.label,
    agentUrl: validated.agentUrl,
    ttlSeconds: validated.ttlSeconds,
    pollMs: validated.pollMs,
    autoPush: validated.autoPush,
    updatedAt: new Date().toISOString(),
  };

  fs.mkdirSync(paths.runtimeDir, { recursive: true });
  fs.writeFileSync(paths.configPath, `${JSON.stringify(savedConfig, null, 2)}\n`, 'utf8');

  const vbsContent = generateStartupVbs({
    projectRoot,
    nodeExe,
    launcherPath: paths.launcherPath,
  });

  writeVbsFile(paths.vbsCopyPath, vbsContent);
  fs.mkdirSync(startupDir, { recursive: true });
  const startupVbsPath = path.join(startupDir, STARTUP_FILE_NAME);
  writeVbsFile(startupVbsPath, vbsContent);

  let started = null;
  if (startNow) {
    stopRunningInstance(paths.pidPath);
    started = startHiddenLauncher({
      projectRoot,
      vbsCopyPath: paths.vbsCopyPath,
      nodeExe,
      launcherPath: paths.launcherPath,
      spawnFn,
    });
  }

  return {
    installed: true,
    startupVbsPath,
    configPath: paths.configPath,
    logPath: paths.logPath,
    config: savedConfig,
    started,
  };
}

function uninstallAutostart({
  projectRoot = path.resolve(__dirname, '..'),
  startupDir = getDefaultStartupDir(),
} = {}) {
  const paths = runtimePaths(projectRoot);
  const stopResult = stopRunningInstance(paths.pidPath);

  const startupVbsPath = path.join(startupDir, STARTUP_FILE_NAME);
  let removedStartupFile = false;
  if (fs.existsSync(startupVbsPath)) {
    fs.unlinkSync(startupVbsPath);
    removedStartupFile = true;
  }

  let disabledConfig = false;
  if (fs.existsSync(paths.configPath)) {
    const prev = readStationJson(paths.configPath) || {};
    prev.enabled = false;
    prev.updatedAt = new Date().toISOString();
    fs.writeFileSync(paths.configPath, `${JSON.stringify(prev, null, 2)}\n`, 'utf8');
    disabledConfig = true;
  }

  return {
    uninstalled: true,
    startupVbsPath,
    removedStartupFile,
    disabledConfig,
    stoppedPid: stopResult.pid,
  };
}

function getAutostartStatus({
  projectRoot = path.resolve(__dirname, '..'),
  startupDir = getDefaultStartupDir(),
} = {}) {
  const paths = runtimePaths(projectRoot);
  const startupVbsPath = path.join(startupDir, STARTUP_FILE_NAME);
  const installed = fs.existsSync(startupVbsPath);
  const config = readStationJson(paths.configPath);

  let pid = null;
  let running = false;
  if (fs.existsSync(paths.pidPath)) {
    const rawPid = Number(fs.readFileSync(paths.pidPath, 'utf8').trim());
    if (Number.isInteger(rawPid) && rawPid > 0) {
      pid = rawPid;
      running = isProcessAlive(rawPid);
    }
  }

  let recentLogs = [];
  if (fs.existsSync(paths.logPath)) {
    const lines = fs
      .readFileSync(paths.logPath, 'utf8')
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);
    recentLogs = lines.slice(-5);
  }

  return {
    installed,
    startupVbsPath,
    configPath: paths.configPath,
    logPath: paths.logPath,
    running,
    pid: running ? pid : null,
    config,
    recentLogs,
  };
}

function parseCliArgs(argv) {
  const command = String(argv[0] || 'status').trim().toLowerCase();
  const opts = { startNow: true, autoPush: true };
  for (const token of argv.slice(1)) {
    if (token === '--no-start') opts.startNow = false;
    else if (token === '--no-auto-push') opts.autoPush = false;
    else if (token === '--auto-push') opts.autoPush = true;
    else if (token.startsWith('--station=')) opts.stationId = token.slice(10);
    else if (token.startsWith('--label=')) opts.label = token.slice(8);
    else if (token.startsWith('--agent-url=')) opts.agentUrl = token.slice(12);
    else if (token.startsWith('--ttl=')) opts.ttlSeconds = Number(token.slice(6));
    else if (token.startsWith('--poll-ms=')) opts.pollMs = Number(token.slice(10));
  }
  return { command, opts };
}

function main() {
  const { command, opts } = parseCliArgs(process.argv.slice(2));
  const projectRoot = path.resolve(__dirname, '..');

  if (command === 'install') {
    const res = installAutostart({ projectRoot, ...opts });
    console.log('✅ ติดตั้งเปิดจุดอ่านบัตรกลางอัตโนมัติเรียบร้อยแล้ว!');
    console.log(`   - จุดอ่าน: ${res.config.stationId} ("${res.config.label}")`);
    console.log(`   - TTL: ${res.config.ttlSeconds}s | Auto-push: ${res.config.autoPush}`);
    console.log(`   - Startup: ${res.startupVbsPath}`);
    console.log(`   - Log: ${res.logPath}`);
    if (res.started) {
      console.log(`   - เริ่มทำงานเบื้องหลังทันทีแล้ว (${res.started.method})`);
    }
    return;
  }

  if (command === 'status') {
    const st = getAutostartStatus({ projectRoot });
    console.log('=== สถานะจุดอ่านบัตรกลาง (Auto-start) ===');
    console.log(`ติดตั้ง Startup: ${st.installed ? '✅ ติดตั้งแล้ว' : '⚪ ยังไม่ติดตั้ง'}`);
    console.log(`ทำงานอยู่ตอนนี้: ${st.running ? `🟢 ทำงานอยู่ (PID ${st.pid})` : '⚪ ไม่ได้ทำงาน'}`);
    if (st.config) {
      console.log(
        `ค่าที่ตั้ง: id=${st.config.stationId} | label="${st.config.label}" | enabled=${st.config.enabled} | ttl=${st.config.ttlSeconds}s | autoPush=${st.config.autoPush}`
      );
    }
    console.log(`ไฟล์ Log: ${st.logPath}`);
    if (st.recentLogs.length > 0) {
      console.log('--- Log ล่าสุด ---');
      for (const line of st.recentLogs) console.log(line);
    }
    return;
  }

  if (command === 'start') {
    const paths = runtimePaths(projectRoot);
    if (!fs.existsSync(paths.configPath)) {
      throw new Error('ยังไม่ได้ตั้งค่า กรุณารัน install ก่อน');
    }
    const cfg = readStationJson(paths.configPath);
    if (!cfg || cfg.enabled !== true) {
      throw new Error('จุดอ่านถูกปิดอยู่ (enabled=false) กรุณารัน install ใหม่');
    }
    const started = startHiddenLauncher({
      projectRoot,
      vbsCopyPath: paths.vbsCopyPath,
      nodeExe: process.execPath,
      launcherPath: paths.launcherPath,
    });
    console.log(`🟢 สั่งเริ่มจุดอ่านบัตรกลางเบื้องหลังแล้ว (${started.method})`);
    return;
  }

  if (command === 'stop') {
    const paths = runtimePaths(projectRoot);
    const res = stopRunningInstance(paths.pidPath);
    console.log(res.stopped ? `🛑 หยุดโปรเซส PID ${res.pid} เรียบร้อย` : '⚪ ไม่พบตัวเชื่อมที่กำลังทำงานอยู่');
    return;
  }

  if (command === 'uninstall') {
    const res = uninstallAutostart({ projectRoot });
    console.log('🗑️ ถอนการเปิดอัตโนมัติเรียบร้อยแล้ว');
    console.log(`   - ลบไฟล์ Startup: ${res.removedStartupFile ? 'ใช่' : 'ไม่พบไฟล์เดิม'}`);
    console.log(`   - ปิดการทำงานใน config: ${res.disabledConfig ? 'ใช่' : 'ไม่พบไฟล์เดิม'}`);
    if (res.stoppedPid) console.log(`   - หยุดโปรเซส PID ${res.stoppedPid} แล้ว`);
    return;
  }

  console.error('คำสั่งที่รองรับ: install | status | start | stop | uninstall');
  process.exitCode = 1;
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(`ERROR: ${err?.message || 'UNKNOWN_ERROR'}`);
    process.exitCode = 1;
  }
}

module.exports = {
  STARTUP_FILE_NAME,
  generateStartupVbs,
  writeVbsFile,
  getDefaultStartupDir,
  installAutostart,
  uninstallAutostart,
  getAutostartStatus,
  runtimePaths,
  stopRunningInstance,
  startHiddenLauncher,
};
