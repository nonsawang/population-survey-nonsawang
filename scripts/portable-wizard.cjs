#!/usr/bin/env node
// Interactive Thai setup & management wizard for Portable Remote Card Station.
// Zero external npm dependencies (uses Node built-ins only).

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline/promises');
const { stdin: input, stdout: output } = require('node:process');
const {
  DEFAULT_AGENT_URL,
  DEFAULT_NHSO_AGENT_URL,
  readEnvFile,
  probeLocalReader,
} = require('./remote-card-station.cjs');
const { requireServiceKey } = require('./lan-service-key.cjs');
const {
  installAutostart,
  uninstallAutostart,
  getAutostartStatus,
  runtimePaths,
  stopRunningInstance,
  startHiddenLauncher,
} = require('./card-station-autostart.cjs');

const STATION_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

function sanitizeSuggestedStationId(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || 'desk-2';
}

function validateStationIdInput(raw) {
  const trimmed = String(raw || '').trim();
  if (!STATION_ID_RE.test(trimmed)) {
    return {
      ok: false,
      value: '',
      error: 'รหัสจุดอ่านใช้ได้เฉพาะตัวอักษรอังกฤษ ตัวเลข เครื่องหมาย - และ _ (1-64 ตัว) เช่น desk-2',
    };
  }
  return { ok: true, value: trimmed, error: '' };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function checkEnvReady(projectRoot) {
  const envPath = path.join(projectRoot, '.env.sync');
  if (!fs.existsSync(envPath)) {
    return {
      ok: false,
      reason: 'MISSING_FILE',
      message: `ไม่พบไฟล์ .env.sync ในโฟลเดอร์ ${projectRoot}`,
    };
  }
  const env = readEnvFile(envPath);
  const url = String(env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !url.startsWith('https://')) {
    return {
      ok: false,
      reason: 'INVALID_URL',
      message: 'ค่า SUPABASE_URL ในไฟล์ .env.sync ต้องเป็น https://...',
    };
  }
  try {
    requireServiceKey(key);
  } catch {
    return {
      ok: false,
      reason: 'INVALID_KEY',
      message: 'ค่า SUPABASE_SERVICE_ROLE_KEY ในไฟล์ .env.sync ไม่ถูกต้องหรือยังไม่ครบ',
    };
  }
  return { ok: true, url };
}

async function runStatus(projectRoot) {
  const st = getAutostartStatus({ projectRoot });
  console.log('');
  console.log('==============================================');
  console.log('  สถานะจุดอ่านบัตรกลาง (Nonsawang Card Station)');
  console.log('==============================================');
  console.log(`โฟลเดอร์ติดตั้ง: ${projectRoot}`);
  console.log(`เปิดอัตโนมัติ (Startup): ${st.installed ? '✅ ติดตั้งแล้ว' : '⚪ ยังไม่ติดตั้ง'}`);
  console.log(`สถานะตัวเชื่อมตอนนี้: ${st.running ? `🟢 ทำงานอยู่ (PID ${st.pid})` : '⚪ ไม่ได้ทำงาน'}`);
  if (st.config) {
    console.log(`รหัสจุด (stationId): ${st.config.stationId}`);
    console.log(`ชื่อจุด (label): ${st.config.label}`);
    console.log(`โหมด Auto-listen: ${st.config.autoPush ? 'เปิด' : 'ปิด'} | TTL: ${st.config.ttlSeconds}s`);
  }

  const probe = await probeLocalReader(DEFAULT_AGENT_URL, fetch, {
    nhsoAgentUrl: DEFAULT_NHSO_AGENT_URL,
  });
  if (probe.readerReady) {
    console.log(`เครื่องอ่านบัตรบน PC นี้: 🟢 พร้อมใช้งาน (${probe.backend}: ${probe.readerName})`);
  } else {
    console.log(`เครื่องอ่านบัตรบน PC นี้: 🟡 ${probe.error || 'ยังไม่พร้อม'}`);
    console.log('  (กรุณาเปิด NHSO SmartCard Agent หรือ E-Form Agent และเสียบเครื่องอ่าน USB)');
  }

  console.log(`ไฟล์ Log: ${st.logPath}`);
  if (fs.existsSync(st.logPath)) {
    const lines = fs
      .readFileSync(st.logPath, 'utf8')
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .slice(-8);
    if (lines.length > 0) {
      console.log('--- Log ล่าสุด ---');
      for (const line of lines) console.log(line);
    }
  }
  console.log('');
}

async function runInstall(projectRoot) {
  console.log('');
  console.log('==============================================');
  console.log('  ติดตั้งจุดอ่านบัตรกลาง (ชุดพกพา รพ.สต.บ้านโนนสว่าง)');
  console.log('==============================================');
  console.log(`โฟลเดอร์นี้: ${projectRoot}`);
  console.log(`Node Runtime: ${process.execPath} (${process.version})`);
  console.log('');

  const envCheck = checkEnvReady(projectRoot);
  if (!envCheck.ok) {
    console.log(`❌ ${envCheck.message}`);
    console.log('');
    console.log('วิธีแก้ไข:');
    console.log('  1. นำไฟล์ .env.sync (คัดลอกมาจากเครื่องหลัก หรือสร้างจาก .env.sync.example)');
    console.log(`  2. วางไว้ที่: ${path.join(projectRoot, '.env.sync')}`);
    console.log('  3. ดับเบิลคลิกไฟล์ 1-Install-CardStation.cmd อีกครั้ง');
    console.log('');
    process.exitCode = 1;
    return;
  }
  console.log('✅ พบการตั้งค่าการเชื่อมต่อฐานข้อมูล (.env.sync) พร้อมใช้งาน');

  const probe = await probeLocalReader(DEFAULT_AGENT_URL, fetch, {
    nhsoAgentUrl: DEFAULT_NHSO_AGENT_URL,
  });
  if (probe.readerReady) {
    console.log(`🟢 พบเครื่องอ่านบัตรแล้ว: ${probe.readerName} (ผ่าน ${probe.backend})`);
  } else {
    console.log(`🟡 ยังไม่พบเครื่องอ่าน/Agent (${probe.error || 'ยังไม่พร้อม'}) — ติดตั้งต่อได้และค่อยเสียบทีหลัง`);
  }
  console.log('');

  const st = getAutostartStatus({ projectRoot });
  const defaultStationId = sanitizeSuggestedStationId(st.config?.stationId || 'desk-2');
  const defaultLabel = String(st.config?.label || 'จุดลงทะเบียน 2').trim();

  const rl = readline.createInterface({ input, output });
  let stationId = '';
  let label = '';
  let autoPush = true;
  try {
    while (!stationId) {
      const ans = await rl.question(
        `1) รหัสจุดอ่าน [ภาษาอังกฤษ/ตัวเลข ห้ามซ้ำกับจุดอื่น] (Enter = ${defaultStationId}): `
      );
      const chosen = ans.trim() || defaultStationId;
      const check = validateStationIdInput(chosen);
      if (check.ok) {
        stationId = check.value;
      } else {
        console.log(`   ⚠️ ${check.error}`);
      }
    }

    const labelAns = await rl.question(
      `2) ชื่อจุดที่จะแสดงบนมือถือ/เว็บ (Enter = ${defaultLabel}): `
    );
    label = labelAns.trim() || defaultLabel;

    const autoAns = await rl.question(
      '3) เปิดโหมดส่งบัตรอัตโนมัติ (Auto-listen) หรือไม่? [Y/n] (Enter = Y): '
    );
    const normAuto = autoAns.trim().toLowerCase();
    autoPush = !(normAuto === 'n' || normAuto === 'no' || normAuto === '0' || normAuto === 'ไม่');
  } finally {
    rl.close();
  }

  console.log('');
  console.log('กำลังติดตั้งเปิดอัตโนมัติและเริ่มทำงานเบื้องหลัง...');
  const res = installAutostart({
    projectRoot,
    nodeExe: process.execPath,
    stationId,
    label,
    autoPush,
    startNow: true,
  });

  console.log(`✅ ติดตั้งสำเร็จ: ${res.config.stationId} ("${res.config.label}")`);
  console.log(`   - ไฟล์ Startup: ${res.startupVbsPath}`);
  console.log('   - รอสักครู่เพื่อตรวจสถานะการทำงาน...');
  await sleep(2500);
  await runStatus(projectRoot);
  console.log('👉 ขั้นตอนต่อไป: เปิดหน้าเว็บระบบบนมือถือ/iPad แล้วกด 🔄 รีเฟรชตรง "แหล่งอ่านบัตร"');
  console.log('');
}

async function runRestart(projectRoot) {
  const paths = runtimePaths(projectRoot);
  if (!fs.existsSync(paths.configPath)) {
    console.log('❌ ยังไม่ได้ติดตั้งจุดอ่านบัตร กรุณาดับเบิลคลิก 1-Install-CardStation.cmd ก่อน');
    process.exitCode = 1;
    return;
  }
  const stopRes = stopRunningInstance(paths.pidPath);
  if (stopRes.stopped) {
    console.log(`🛑 หยุดโปรเซสเดิม PID ${stopRes.pid} แล้ว`);
  }
  await sleep(1000);
  const started = startHiddenLauncher({
    projectRoot,
    vbsCopyPath: paths.vbsCopyPath,
    nodeExe: process.execPath,
    launcherPath: paths.launcherPath,
  });
  console.log(`🟢 เริ่มทำงานเบื้องหลังใหม่แล้ว (${started.method})`);
  await sleep(2500);
  await runStatus(projectRoot);
}

async function runUninstall(projectRoot, skipConfirm = false) {
  console.log('');
  if (!skipConfirm) {
    const rl = readline.createInterface({ input, output });
    try {
      const ans = await rl.question('ต้องการถอนการเปิดจุดอ่านบัตรกลางอัตโนมัติจากเครื่องนี้ใช่หรือไม่? [y/N]: ');
      const norm = ans.trim().toLowerCase();
      if (!(norm === 'y' || norm === 'yes' || norm === 'ใช่')) {
        console.log('ยกเลิกการถอนการติดตั้งแล้ว');
        return;
      }
    } finally {
      rl.close();
    }
  }
  const res = uninstallAutostart({ projectRoot });
  console.log('🗑️ ถอนการติดตั้งเรียบร้อยแล้ว');
  console.log(`   - ลบไฟล์ Startup: ${res.removedStartupFile ? 'ใช่' : 'ไม่พบไฟล์เดิม'}`);
  console.log(`   - ปิดการทำงานใน config: ${res.disabledConfig ? 'ใช่' : 'ไม่พบไฟล์เดิม'}`);
  if (res.stoppedPid) console.log(`   - หยุดโปรเซส PID ${res.stoppedPid} แล้ว`);
  console.log('');
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = String(args.find((a) => !a.startsWith('--')) || 'install').toLowerCase();
  const skipConfirm = args.includes('--yes');
  const projectRoot = path.resolve(__dirname, '..');

  if (cmd === 'install') return runInstall(projectRoot);
  if (cmd === 'status') return runStatus(projectRoot);
  if (cmd === 'restart') return runRestart(projectRoot);
  if (cmd === 'uninstall') return runUninstall(projectRoot, skipConfirm);

  console.error('คำสั่งที่รองรับ: install | status | restart | uninstall');
  process.exitCode = 1;
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`ERROR: ${err?.message || 'UNKNOWN_ERROR'}`);
    process.exitCode = 1;
  });
}

module.exports = {
  sanitizeSuggestedStationId,
  validateStationIdInput,
  checkEnvReady,
  runStatus,
};
