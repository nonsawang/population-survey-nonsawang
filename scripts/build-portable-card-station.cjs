#!/usr/bin/env node
// Build a standalone, zero-npm-install Portable Remote Card Station package (folder + ZIP).
// Usage:
//   node scripts/build-portable-card-station.cjs [--no-node] [--no-env] [--no-zip] [--out=<dir>]

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { readEnvFile } = require('./remote-card-station.cjs');
const { requireServiceKey } = require('./lan-service-key.cjs');

const PACKAGE_FOLDER_NAME = 'Nonsawang-CardStation-Portable';
const MINIMAL_SCRIPTS = [
  'remote-card-station.cjs',
  'remote-card-station-launcher.cjs',
  'card-station-autostart.cjs',
  'lan-service-key.cjs',
  'portable-wizard.cjs',
];

function extractMinimalEnv(rawEnv = {}) {
  const supabaseUrl = String(rawEnv.SUPABASE_URL || rawEnv.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const serviceKey = String(rawEnv.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  if (!supabaseUrl || !supabaseUrl.startsWith('https://')) {
    throw new Error('HTTPS_SUPABASE_URL_REQUIRED');
  }
  requireServiceKey(serviceKey);

  return {
    SUPABASE_URL: supabaseUrl,
    SUPABASE_SERVICE_ROLE_KEY: serviceKey,
  };
}

function buildCmdContent(commandName, titleText) {
  const lines = [
    '@echo off',
    'chcp 65001 >nul',
    'setlocal',
    'cd /d "%~dp0"',
    `title ${titleText}`,
    'set "NODE_BIN=%~dp0runtime\\node.exe"',
    'if not exist "%NODE_BIN%" (',
    '  where node >nul 2>nul',
    '  if errorlevel 1 (',
    '    echo [ERROR] node.exe not found. Please keep the runtime folder next to this file.',
    '    pause',
    '    exit /b 1',
    '  )',
    '  set "NODE_BIN=node"',
    ')',
    `"%NODE_BIN%" "%~dp0scripts\\portable-wizard.cjs" ${commandName}`,
    'echo.',
    'pause',
  ];
  return `${lines.join('\r\n')}\r\n`;
}

function buildReadmeThai() {
  const lines = [
    '============================================================',
    '  ชุดติดตั้งจุดอ่านบัตรกลาง (พกพา) — รพ.สต.บ้านโนนสว่าง',
    '  (ไม่ต้องก๊อปทั้งโปรเจกต์ / ไม่ต้อง npm install / ไม่ต้อง Admin)',
    '============================================================',
    '',
    'ขั้นตอนติดตั้งบนเครื่อง PC / โน้ตบุ๊กเครื่องใหม่ (ใช้เวลา ~10 วินาที)',
    '------------------------------------------------------------',
    '1. แตกไฟล์ ZIP ไปไว้ในโฟลเดอร์ถาวรบนเครื่อง เช่น:',
    '   C:\\NonsawangCardStation',
    '   (ห้ามรันจากในหน้าต่าง ZIP หรือแฟลชไดรฟ์ที่กำลังจะถอดออก)',
    '',
    '2. เสียบเครื่องอ่านบัตรประชาชน USB และเปิดโปรแกรมอ่านบัตรอย่างใดอย่างหนึ่งทิ้งไว้:',
    '   - NHSO SmartCard Agent (พอร์ต 8189) — แนะนำ',
    '   - หรือ E-Form Agent (พอร์ต 8444)',
    '',
    '3. ดับเบิลคลิกไฟล์:',
    '   1-Install-CardStation.cmd',
    '   แล้วกรอก:',
    '   - รหัสจุดอ่าน (ห้ามซ้ำกับจุดอื่น เช่น desk-2, screen-1, mobile-1)',
    '   - ชื่อจุดที่แสดงบนมือถือ/เว็บ (เช่น จุดลงทะเบียน 2)',
    '   - โหมดส่งบัตรอัตโนมัติ (กด Enter เพื่อเปิด)',
    '',
    'เสร็จแล้ว! ตัวเชื่อมจะทำงานเบื้องหลังทันที และจะเปิดเองอัตโนมัติทุกครั้งที่เปิดเครื่อง Windows',
    '',
    'ไฟล์คำสั่งอื่นๆ',
    '------------------------------------------------------------',
    '- 2-Check-Status.cmd         : ตรวจสถานะตัวเชื่อม, เครื่องอ่านบัตร, และ log ล่าสุด',
    '- 3-Restart-CardStation.cmd  : สั่งเริ่มตัวเชื่อมใหม่ (กรณีเครื่องอ่านค้าง)',
    '- 4-Uninstall-CardStation.cmd: ถอนการเปิดอัตโนมัติออกจากเครื่องนี้',
    '',
    'คำเตือนด้านความปลอดภัย',
    '------------------------------------------------------------',
    '- ไฟล์ .env.sync ข้างในมีกุญแจเชื่อมต่อระบบ (SUPABASE_URL และ SUPABASE_SERVICE_ROLE_KEY เท่านั้น)',
    '  ไม่มีรหัสผ่านฐาน HOSxP — แต่ห้ามส่งไฟล์ ZIP นี้เผยแพร่นอก รพ.สต.',
    '- โปรแกรมเชื่อมต่อเฉพาะเครื่องอ่านบน PC นี้ (127.0.0.1) และไม่พิมพ์เลขบัตรลงไฟล์ log',
    '',
  ];
  return lines.join('\r\n');
}

function buildPortablePackage({
  projectRoot = path.resolve(__dirname, '..'),
  outBaseDir = path.join(projectRoot, 'lan-runtime', 'portable-card-station'),
  includeNode = true,
  includeEnv = true,
  createZip = true,
  nodeExe = process.execPath,
} = {}) {
  const folderPath = path.join(outBaseDir, PACKAGE_FOLDER_NAME);
  const zipPath = path.join(outBaseDir, `${PACKAGE_FOLDER_NAME}.zip`);

  fs.rmSync(folderPath, { recursive: true, force: true });
  fs.mkdirSync(path.join(folderPath, 'scripts'), { recursive: true });

  const files = [];

  for (const name of MINIMAL_SCRIPTS) {
    const src = path.join(projectRoot, 'scripts', name);
    const dst = path.join(folderPath, 'scripts', name);
    fs.copyFileSync(src, dst);
    files.push(`scripts/${name}`);
  }

  if (includeNode) {
    fs.mkdirSync(path.join(folderPath, 'runtime'), { recursive: true });
    const nodeDst = path.join(folderPath, 'runtime', 'node.exe');
    fs.copyFileSync(nodeExe, nodeDst);
    files.push('runtime/node.exe');
  }

  const exampleEnv = [
    'SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co',
    'SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVICE_ROLE_KEY',
    '',
  ].join('\r\n');
  fs.writeFileSync(path.join(folderPath, '.env.sync.example'), exampleEnv, 'utf8');
  files.push('.env.sync.example');

  if (includeEnv) {
    const envPath = path.join(projectRoot, '.env.sync');
    if (!fs.existsSync(envPath)) {
      throw new Error('ENV_SYNC_FILE_NOT_FOUND');
    }
    const minimalEnv = extractMinimalEnv(readEnvFile(envPath));
    const envContent = [
      `SUPABASE_URL=${minimalEnv.SUPABASE_URL}`,
      `SUPABASE_SERVICE_ROLE_KEY=${minimalEnv.SUPABASE_SERVICE_ROLE_KEY}`,
      '',
    ].join('\r\n');
    fs.writeFileSync(path.join(folderPath, '.env.sync'), envContent, 'utf8');
    files.push('.env.sync');
  }

  const cmdSpecs = [
    ['1-Install-CardStation.cmd', 'install', 'Nonsawang Card Station - Install'],
    ['2-Check-Status.cmd', 'status', 'Nonsawang Card Station - Status'],
    ['3-Restart-CardStation.cmd', 'restart', 'Nonsawang Card Station - Restart'],
    ['4-Uninstall-CardStation.cmd', 'uninstall', 'Nonsawang Card Station - Uninstall'],
  ];
  for (const [filename, cmdName, titleText] of cmdSpecs) {
    fs.writeFileSync(path.join(folderPath, filename), buildCmdContent(cmdName, titleText), 'utf8');
    files.push(filename);
  }

  fs.writeFileSync(path.join(folderPath, 'README-THAI.txt'), `\uFEFF${buildReadmeThai()}`, 'utf8');
  files.push('README-THAI.txt');

  let zipSizeBytes = 0;
  if (createZip) {
    if (fs.existsSync(zipPath)) {
      fs.unlinkSync(zipPath);
    }
    const psQuote = (p) => `'${String(p).replace(/'/g, "''")}'`;
    const psCmd = `Compress-Archive -Path ${psQuote(folderPath)} -DestinationPath ${psQuote(zipPath)} -Force`;
    execFileSync('powershell.exe', ['-NoProfile', '-Command', psCmd], {
      stdio: 'pipe',
    });
    zipSizeBytes = fs.statSync(zipPath).size;
  }

  return {
    folderPath,
    zipPath: createZip ? zipPath : null,
    includeNode,
    includeEnv,
    zipSizeBytes,
    files,
  };
}

function parseArgs(argv) {
  const opts = {
    includeNode: true,
    includeEnv: true,
    createZip: true,
  };
  for (const token of argv) {
    if (token === '--no-node') opts.includeNode = false;
    else if (token === '--no-env') opts.includeEnv = false;
    else if (token === '--no-zip') opts.createZip = false;
    else if (token.startsWith('--out=')) opts.outBaseDir = path.resolve(token.slice(6));
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const res = buildPortablePackage(opts);
  console.log('✅ สร้างชุดไฟล์พกพาจุดอ่านบัตรกลางเรียบร้อยแล้ว!');
  console.log(`   - โฟลเดอร์: ${res.folderPath}`);
  if (res.zipPath) {
    const mb = (res.zipSizeBytes / (1024 * 1024)).toFixed(1);
    console.log(`   - ไฟล์ ZIP: ${res.zipPath} (${mb} MB)`);
  }
  console.log(`   - รวม runtime/node.exe: ${res.includeNode ? 'ใช่ (ไม่ต้องลง Node.js เพิ่ม)' : 'ไม่'}`);
  console.log(`   - รวม .env.sync (เฉพาะ SUPABASE_URL + SERVICE_ROLE_KEY): ${res.includeEnv ? 'ใช่ (ตัดรหัส HOSxP ออกทั้งหมด)' : 'ไม่'}`);
  console.log(`   - จำนวนไฟล์: ${res.files.length}`);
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
  PACKAGE_FOLDER_NAME,
  MINIMAL_SCRIPTS,
  extractMinimalEnv,
  buildPortablePackage,
};
