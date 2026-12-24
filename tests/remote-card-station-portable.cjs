const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createSupabaseRpcClient } = require('../scripts/remote-card-station.cjs');
const { writeVbsFile } = require('../scripts/card-station-autostart.cjs');
const {
  PACKAGE_FOLDER_NAME,
  MINIMAL_SCRIPTS,
  extractMinimalEnv,
  buildPortablePackage,
} = require('../scripts/build-portable-card-station.cjs');
const { validateStationIdInput } = require('../scripts/portable-wizard.cjs');

(async () => {
  const root = path.resolve(__dirname, '..');

  // 1. Syntax checks
  for (const rel of [
    'scripts/remote-card-station.cjs',
    'scripts/remote-card-station-launcher.cjs',
    'scripts/card-station-autostart.cjs',
    'scripts/portable-wizard.cjs',
    'scripts/build-portable-card-station.cjs',
  ]) {
    execFileSync(process.execPath, ['--check', rel], { cwd: root, stdio: 'pipe' });
  }

  // 2. createSupabaseRpcClient tests (JWT vs sb_secret_, 204, JSON, error, no secret leak)
  const fakeJwt = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url') + '.sig';
  const fakeSecret = 'sb_secret_' + 'z'.repeat(28);
  const captured = [];

  const jwtClient = createSupabaseRpcClient('https://demo.supabase.co/', fakeJwt, async (url, init) => {
    captured.push({ url, init });
    if (url.includes('void_fn')) return { ok: true, status: 204, async text() { return ''; } };
    if (url.includes('err_fn')) {
      return {
        ok: false,
        status: 400,
        async text() { return JSON.stringify({ code: 'P0001', message: 'REQUEST_STATE_CHANGED' }); },
      };
    }
    return { ok: true, status: 200, async text() { return JSON.stringify(42); } };
  });

  const okRes = await jwtClient.rpc('remote_card_push_latest', { p_station_id: 'desk-2' });
  assert.deepEqual(okRes, { data: 42, error: null });
  assert.equal(captured[0].url, 'https://demo.supabase.co/rest/v1/rpc/remote_card_push_latest');
  assert.equal(captured[0].init.headers.apikey, fakeJwt);
  assert.equal(captured[0].init.headers.Authorization, `Bearer ${fakeJwt}`);

  const voidRes = await jwtClient.rpc('void_fn', {});
  assert.deepEqual(voidRes, { data: null, error: null });

  const errRes = await jwtClient.rpc('err_fn', {});
  assert.equal(errRes.data, null);
  assert.equal(errRes.error.code, 'P0001');
  assert.equal(errRes.error.message, 'REQUEST_STATE_CHANGED');
  assert.ok(!JSON.stringify(errRes).includes(fakeJwt));

  const secretCaptured = [];
  const secretClient = createSupabaseRpcClient('https://demo.supabase.co', fakeSecret, async (url, init) => {
    secretCaptured.push({ url, init });
    return { ok: true, status: 200, async text() { return 'null'; } };
  });
  const secRes = await secretClient.rpc('remote_card_claim', { p_station_id: 'desk-2' });
  assert.deepEqual(secRes, { data: null, error: null });
  assert.equal(secretCaptured[0].init.headers.apikey, fakeSecret);
  assert.equal(secretCaptured[0].init.headers.Authorization, undefined);

  // 3. writeVbsFile Unicode safety
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'card-portable-test-'));
  try {
    const asciiVbs = path.join(tmpDir, 'ascii.vbs');
    writeVbsFile(asciiVbs, 'WScript.Echo "OK"\r\n');
    const asciiBuf = fs.readFileSync(asciiVbs);
    assert.notEqual(asciiBuf[0], 0xff);
    assert.equal(asciiBuf.toString('utf8'), 'WScript.Echo "OK"\r\n');

    const thaiVbs = path.join(tmpDir, 'thai.vbs');
    const thaiContent = 'shell.CurrentDirectory = "C:\\จุดอ่านบัตร"\r\n';
    writeVbsFile(thaiVbs, thaiContent);
    const thaiBuf = fs.readFileSync(thaiVbs);
    assert.equal(thaiBuf[0], 0xff);
    assert.equal(thaiBuf[1], 0xfe);
    assert.equal(thaiBuf.subarray(2).toString('utf16le'), thaiContent);

    // 4. validateStationIdInput
    assert.equal(validateStationIdInput('desk-2').ok, true);
    assert.equal(validateStationIdInput('screen_1').ok, true);
    assert.equal(validateStationIdInput('จุด2').ok, false);
    assert.equal(validateStationIdInput('bad id').ok, false);

    // 5. extractMinimalEnv strips unrelated secrets
    const minimal = extractMinimalEnv({
      NEXT_PUBLIC_SUPABASE_URL: 'https://demo.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: fakeJwt,
      HOSXP_DB_PASS: 'SUPER_SECRET_MYSQL_PASS',
      HOSXP_DB_USER: 'root',
      NHSO_TOKEN: 'secret-token',
    });
    assert.deepEqual(Object.keys(minimal).sort(), ['SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_URL']);
    assert.equal(minimal.SUPABASE_URL, 'https://demo.supabase.co');

    // 6. buildPortablePackage produces a standalone zero-node_modules bundle
    const fakeProj = path.join(tmpDir, 'proj');
    fs.mkdirSync(path.join(fakeProj, 'scripts'), { recursive: true });
    for (const s of MINIMAL_SCRIPTS) {
      fs.copyFileSync(path.join(root, 'scripts', s), path.join(fakeProj, 'scripts', s));
    }
    fs.writeFileSync(
      path.join(fakeProj, '.env.sync'),
      [
        'SUPABASE_URL=https://demo.supabase.co',
        `SUPABASE_SERVICE_ROLE_KEY=${fakeJwt}`,
        'HOSXP_DB_PASS=MUST_NOT_APPEAR',
        'HOSXP_DB_USER=sa',
        '',
      ].join('\n'),
      'utf8'
    );

    const outBase = path.join(tmpDir, 'out');
    const built = buildPortablePackage({
      projectRoot: fakeProj,
      outBaseDir: outBase,
      includeNode: false,
      includeEnv: true,
      createZip: false,
    });
    assert.equal(built.folderPath, path.join(outBase, PACKAGE_FOLDER_NAME));

    for (const s of MINIMAL_SCRIPTS) {
      assert.equal(fs.existsSync(path.join(built.folderPath, 'scripts', s)), true, `missing ${s}`);
    }
    for (const f of [
      '1-Install-CardStation.cmd',
      '2-Check-Status.cmd',
      '3-Restart-CardStation.cmd',
      '4-Uninstall-CardStation.cmd',
      'README-THAI.txt',
      '.env.sync',
      '.env.sync.example',
    ]) {
      assert.equal(fs.existsSync(path.join(built.folderPath, f)), true, `missing ${f}`);
    }

    const portableEnv = fs.readFileSync(path.join(built.folderPath, '.env.sync'), 'utf8');
    assert.ok(portableEnv.includes('SUPABASE_URL=https://demo.supabase.co'));
    assert.ok(portableEnv.includes('SUPABASE_SERVICE_ROLE_KEY='));
    assert.ok(!portableEnv.includes('HOSXP_DB_PASS'));
    assert.ok(!portableEnv.includes('MUST_NOT_APPEAR'));
    assert.ok(!portableEnv.includes('HOSXP_DB_USER'));

    // Verify zero node_modules dependency by running inside isolated temp folder
    const verifyCode = [
      "const assert = require('node:assert/strict');",
      "const w = require('./scripts/remote-card-station.cjs');",
      "require('./scripts/remote-card-station-launcher.cjs');",
      "require('./scripts/card-station-autostart.cjs');",
      "require('./scripts/lan-service-key.cjs');",
      "require('./scripts/portable-wizard.cjs');",
      "const env = w.readEnvFile('.env.sync');",
      "const cfg = w.validateStationConfig({ supabaseUrl: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY, stationId: 'desk-2', label: 'จุดลงทะเบียน 2' });",
      "const client = w.createSupabaseRpcClient(cfg.supabaseUrl, cfg.serviceKey);",
      "assert.equal(typeof client.rpc, 'function');",
      "console.log('ISOLATED_OK');",
    ].join(' ');
    const out = execFileSync(process.execPath, ['-e', verifyCode], {
      cwd: built.folderPath,
      encoding: 'utf8',
    });
    assert.ok(out.includes('ISOLATED_OK'), `unexpected isolated run output: ${out}`);

    console.log('PASS: portable card station RPC client, Unicode VBS, minimal env stripping, zero-node_modules isolation, and syntax checks');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
