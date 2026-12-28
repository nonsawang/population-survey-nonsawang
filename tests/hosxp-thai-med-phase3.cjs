const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');
const servicesConfig = require('../config/nhso-close-services.json');
const { resolveCloseService } = require('../scripts/nhso-close-service-config.cjs');
const { writeThaiMedAuth } = require('../scripts/hosxp-thai-med-auth-writeback.cjs');
const {
  cidHash,
  loadThaiMedCloseInput,
  hosxpCloseLedgerAdapter,
  logThaiMedCloseState,
  reconcile,
} = require('../scripts/nhso-thai-med-close.cjs');
const { verify } = require('../scripts/hosxp-thai-med-preflight.cjs');
const { resolveConfig } = require('../scripts/hosxp-thai-med-config.cjs');

function makeValidCid(prefix12) {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(prefix12[i]) * (13 - i);
  return `${prefix12}${(11 - (sum % 11)) % 10}`;
}

function makeMockCloseDb({ cid, vn = '691225140000', screenDate = '2026-12-25', total = 393.75, pttype = '82', closed = 0, existingAuth = null, includeVisitPttype = true, authenMainInscl = [], patientMainInscl = 'WEL' }) {
  const state = {
    importLedger: [{ vn, person_id: '0020117', screen_date: screenDate, total_price: total, health_med_service_id: 43743 }],
    closeLedger: [],
    ovst: [{ vn, hn: '0020117', vstdate: screenDate, vsttime: '14:00:00', pttype, cid, hospmain: '10708', hospsub: '05080', pttypeno: 'ท82', staff: '0020' }],
    visitPttype: includeVisitPttype ? [{ vn, pttype, auth_code: existingAuth, pttype_number: 1 }] : [],
    vnStat: [{ vn, paid_money: 0, uc_money: total, income: total }],
    opitemreceTotal: total,
    hmsCount: 1,
    closedCount: closed,
    authenRows: authenMainInscl.map((m) => ({ maininscl: m })),
    patientEntitlementRows: patientMainInscl ? [{ maininscl: patientMainInscl }] : [],
  };

  return {
    state,
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    async query() { return [[]]; },
    async execute(sql, params = []) {
      const s = String(sql).trim();
      if (/^SELECT GET_LOCK/i.test(s)) return [[{ ok: 1 }]];
      if (/^SELECT RELEASE_LOCK/i.test(s)) return [[{ ok: 1 }]];
      if (/information_schema\.tables.*survey_thai_med_close_ledger.*visit_pttype/is.test(s) || /table_name IN \('visit_pttype','ovst','survey_thai_med_import_ledger','survey_thai_med_close_ledger'\)/i.test(s)) {
        return [[{ ENGINE: 'InnoDB' }, { ENGINE: 'InnoDB' }, { ENGINE: 'InnoDB' }, { ENGINE: 'InnoDB' }]];
      }
      if (/table_name='survey_thai_med_close_ledger'/i.test(s)) {
        return [[{ table_name: 'survey_thai_med_close_ledger', engine: 'InnoDB' }]];
      }
      if (/^SELECT vn, person_id, screen_date, total_price, health_med_service_id FROM survey_thai_med_import_ledger/i.test(s)) {
        return [state.importLedger.filter((r) => r.vn === params[0] && r.person_id === params[1])];
      }
      if (/^SELECT vn, person_id FROM survey_thai_med_import_ledger/i.test(s)) {
        return [state.importLedger.filter((r) => r.vn === params[0] && r.person_id === params[1])];
      }
      if (/FROM ovst o JOIN patient p/i.test(s)) {
        return [state.ovst.filter((r) => r.vn === params[0]).map((r) => ({
          ...r,
          closed: state.closedCount,
          total: state.opitemreceTotal,
          hms_cnt: state.hmsCount,
        }))];
      }
      if (/^SELECT pttype, hospmain, hospsub, pttypeno, staff FROM ovst/i.test(s)) {
        return [state.ovst.filter((r) => r.vn === params[0])];
      }
      if (/^SELECT paid_money, uc_money, income FROM vn_stat/i.test(s)) {
        return [state.vnStat.filter((r) => r.vn === params[0])];
      }
      if (/FROM nhso_authencode/i.test(s)) {
        return [state.authenRows];
      }
      if (/FROM patient p LEFT JOIN pttype t/i.test(s)) {
        return [state.patientEntitlementRows];
      }
      if (/FROM survey_thai_med_close_ledger WHERE intent_id=\?/i.test(s)) {
        return [state.closeLedger.filter((r) => r.intent_id === params[0] || (r.zone === params[1] && r.hcode === params[2] && r.vn === params[3] && r.service_code === params[4]))];
      }
      if (/^INSERT INTO survey_thai_med_close_ledger/i.test(s)) {
        state.closeLedger.push({
          id: params[0], intent_id: params[1], person_id: params[2], zone: params[3],
          hcode: params[4], vn: params[5], service_code: params[6], request_hash: params[7],
          transaction_id: params[8], owner_id: params[9], state: params[10], total_amount: params[11],
          seq: params[12], authen_code: params[13], created_at: params[14], updated_at: params[15],
        });
        return [{ affectedRows: 1 }];
      }
      if (/^UPDATE survey_thai_med_close_ledger SET state=\?, seq=\?, authen_code=\?, updated_at=\? WHERE id=\? AND owner_id=\?/i.test(s)) {
        const row = state.closeLedger.find((r) => r.id === params[4] && r.owner_id === params[5]);
        if (!row) return [{ affectedRows: 0 }];
        row.state = params[0]; row.seq = params[1]; row.authen_code = params[2]; row.updated_at = params[3];
        return [{ affectedRows: 1 }];
      }
      if (/^SELECT id, intent_id, person_id, zone, hcode, vn, service_code, total_amount, seq, authen_code FROM survey_thai_med_close_ledger WHERE state='confirmed'/i.test(s)) {
        return [state.closeLedger.filter((r) => r.state === 'confirmed' && r.authen_code)];
      }
      if (/^UPDATE survey_thai_med_close_ledger SET state='written'/i.test(s)) {
        const row = state.closeLedger.find((r) => r.id === params[1]);
        if (row && ['confirmed', 'written'].includes(row.state)) {
          row.state = 'written'; row.updated_at = params[0];
          return [{ affectedRows: 1 }];
        }
        return [{ affectedRows: 0 }];
      }
      if (/^SELECT auth_code FROM visit_pttype WHERE vn=\? AND pttype=\? FOR UPDATE/i.test(s)) {
        return [state.visitPttype.filter((r) => r.vn === params[0] && r.pttype === params[1])];
      }
      if (/^SELECT auth_code FROM visit_pttype WHERE vn=\? AND auth_code IS NOT NULL/i.test(s)) {
        return [state.visitPttype.filter((r) => r.vn === params[0] && r.auth_code)];
      }
      if (/^INSERT INTO visit_pttype/i.test(s)) {
        state.visitPttype.push({ vn: params[0], pttype: params[1], staff: params[2], auth_code: params[7] });
        return [{ affectedRows: 1 }];
      }
      if (/^UPDATE visit_pttype SET auth_code=\?/i.test(s)) {
        const row = state.visitPttype.find((r) => r.vn === params[1] && r.pttype === params[2] && (!r.auth_code));
        if (!row) return [{ affectedRows: 0 }];
        row.auth_code = params[0];
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unhandled SQL in mock close DB: ${s}`);
    },
  };
}

function makeMockSource(initialLogs = []) {
  const logs = [...initialLogs];
  return {
    logs,
    from(table) {
      assert.equal(table, 'activity_logs');
      return {
        _action: null,
        select() { return this; },
        eq(col, val) { if (col === 'action') this._action = val; return this; },
        order() { return this; },
        limit() { return this; },
        then(resolve) {
          const data = logs
            .filter((r) => !this._action || r.action === this._action)
            .slice()
            .reverse();
          resolve({ data, error: null });
        },
        async insert(rows) {
          rows.forEach((r, idx) => logs.push({ id: logs.length + idx + 1, created_at: '2026-12-25T07:05:00.000Z', ...r }));
          return { error: null };
        },
      };
    },
  };
}

async function runTests() {
  // 1. Close ledger DDL cleanliness
  const ddl = fs.readFileSync(path.join(root, 'scripts/hosxp-thai-med-close-ledger.sql'), 'utf8');
  assert.ok(!ddl.includes('--'));
  assert.ok(!ddl.includes(';'));
  assert.ok(ddl.includes('CREATE TABLE IF NOT EXISTS survey_thai_med_close_ledger'));
  assert.ok(ddl.includes('total_amount DECIMAL(10,2) NOT NULL'));
  assert.ok(ddl.includes('ENGINE=InnoDB'));

  // 2. Shared ESM helpers
  const tmMod = await import(pathToFileURL(path.join(root, 'lib/thai-med-service.mjs')).href);
  const idMod = await import(pathToFileURL(path.join(root, 'lib/close-rights-identity.mjs')).href);
  const priceMod = await import(pathToFileURL(path.join(root, 'lib/close-rights-prices.mjs')).href);

  assert.equal(tmMod.suggestNextThaiMedAppointmentDate('2026-12-25', 7), '2027-01-01');
  assert.equal(tmMod.suggestNextThaiMedAppointmentDate('invalid', 7), '');

  const parsedIntent = tmMod.parseThaiMedCloseIntentRow({
    target_id: '0020117',
    details: JSON.stringify({ intentId: 'int-1', vn: '691225140000', screenDate: '2026-12-25', state: 'written', authenCode: 'EP123', totalAmount: 393.75 }),
  });
  assert.equal(parsedIntent.intentId, 'int-1');
  assert.equal(parsedIntent.authenCode, 'EP123');
  assert.equal(parsedIntent.totalAmount, 393.75);

  const slipHtml = tmMod.buildThaiMedAppointmentSlipHtml({
    person: { name: 'นายทดสอบ <script>alert(1)</script>', age: 55, house: '12', moo: '14', maskedCid: '1-xxxx-xxxxx-xx-8' },
    record: { screenDate: '2026-12-25', nextAppointmentDate: '2027-01-01', cc: 'ปวดบ่า', bodyZoneKey: 'shoulder', providerId: 9, resultId: 1, operations: [{ itemId: 63, minutes: 60 }], herbalDrugs: [{ icode: '1660112', qty: 1 }], note: 'ประคบอุ่น' },
  });
  assert.ok(slipHtml.includes('ใบนัดรับบริการแพทย์แผนไทยต่อเนื่อง'));
  assert.ok(slipHtml.includes('๑ มกราคม ๒๕๗๐'));
  assert.ok(slipHtml.includes('ข้อปฏิบัติตัวก่อนมารับบริการนวดต่อเนื่อง'));
  assert.ok(slipHtml.includes('&lt;script&gt;'));
  assert.ok(!slipHtml.includes('<script>alert(1)</script>'));
  assert.ok(slipHtml.includes('1-xxxx-xxxxx-xx-8'));

  assert.equal(priceMod.closeRightsPrice('THAI_MED').defaultSatang, 35000);
  assert.deepEqual(idMod.shouldAutoPollReadiness({ statusDetail: { hasTodayService: true, isApproved: true, isImported: false } }, 'THAI_MED'), { active: true, reason: 'vn' });
  assert.deepEqual(idMod.shouldAutoPollReadiness({ statusDetail: { hasTodayService: true, isApproved: true, isImported: true } }, 'THAI_MED'), { active: false, reason: '' });

  // 3. Config service resolution
  assert.equal(
    resolveCloseService(servicesConfig, { hcode: '05080', zone: 'production', screeningType: 'THAI_MED' }),
    'PG0060001'
  );

  // 4. Preflight verify() exposes closeLedgerInstalled & readyToClose
  const cfg = resolveConfig();
  const baseCatalog = {
    departments: [{ depcode: '014' }],
    specialties: [{ spclty: '01' }],
    doctors: [{ code: '0020' }],
    pttypes: [{ pttype: '89', isuse: 'Y' }],
    serials: cfg.requiredSerials.map((name) => ({ name, serial_no: 9999999 })),
    maxQueueId: 1, maxServiceId: 1, maxOperationId: 1, maxTreatmentId: 1,
    providers: [{ health_med_provider_id: 6 }, { health_med_provider_id: 9 }, { health_med_provider_id: 10 }],
    nondrugs: [{ icode: '3903052' }, { icode: '3905558' }, { icode: '3000976' }],
    herbalDrugs: [{ icode: '1660112' }],
    ledgerInstalled: true,
    closeLedgerInstalled: false,
  };
  const pfNoClose = verify(baseCatalog, cfg);
  assert.equal(pfNoClose.readyToWrite, true);
  assert.equal(pfNoClose.closeLedgerInstalled, false);
  assert.equal(pfNoClose.readyToClose, false);
  assert.equal(verify({ ...baseCatalog, closeLedgerInstalled: true }, cfg).readyToClose, true);

  // 5. loadThaiMedCloseInput (fractional herbal amount 393.75, cidHash, fallback, already-closed)
  const patientCid = makeValidCid('145990034410');
  const recorderCid = makeValidCid('145990034410');
  const hash = cidHash(patientCid);
  const nowMs = Date.parse('2026-12-25T07:10:00Z');
  const db = makeMockCloseDb({ cid: patientCid, total: 393.75, pttype: '82' });
  const baseIntent = {
    intentId: '11111111-1111-4111-8111-111111111111',
    personId: '0020117',
    vn: '691225140000',
    screenDate: '2026-12-25',
    cardCidHash: hash,
    expectedAmount: 393.75,
    actorId: 'u1',
  };
  const loaded = await loadThaiMedCloseInput({
    db,
    intent: baseIntent,
    config: { hcode: '05080', token: 'tok', department: { code: '014', name: 'ห้องตรวจโรค' }, sourceId: 'HOSxP_PCU_05080', recorders: { u1: recorderCid } },
    now: nowMs,
    allowPatientEntitlementFallback: true,
    servicesConfig,
  });
  assert.equal(loaded.totalAmount, 393.75);
  assert.equal(loaded.input.claimServiceCode, 'PG0060001');
  assert.equal(loaded.input.mainInsclCode, 'WEL');
  assert.equal(loaded.pttype, '82');

  await assert.rejects(
    () => loadThaiMedCloseInput({ db, intent: { ...baseIntent, cardCidHash: '0'.repeat(64) }, config: { hcode: '05080', token: 'tok', sourceId: 'S', recorders: { u1: recorderCid } }, now: nowMs, allowPatientEntitlementFallback: true, servicesConfig }),
    (err) => err.message === 'LIVE_VISIT_MISMATCH_OR_ALREADY_CLOSED'
  );
  await assert.rejects(
    () => loadThaiMedCloseInput({ db: makeMockCloseDb({ cid: patientCid, total: 393.75, closed: 1 }), intent: baseIntent, config: { hcode: '05080', token: 'tok', sourceId: 'S', recorders: { u1: recorderCid } }, now: nowMs, allowPatientEntitlementFallback: true, servicesConfig }),
    (err) => err.message === 'LIVE_VISIT_MISMATCH_OR_ALREADY_CLOSED'
  );

  // 6. hosxpCloseLedgerAdapter reserve / replay / hash mismatch
  const adapter = hosxpCloseLedgerAdapter(db, { intent: baseIntent, input: loaded.input, now: () => nowMs });
  const r1 = await adapter.reserveManualIntent(baseIntent.intentId, 'a'.repeat(64), 'owner-1');
  assert.equal(r1.acquired, true);
  const r2 = await adapter.reserveManualIntent(baseIntent.intentId, 'a'.repeat(64), 'owner-1');
  assert.equal(r2.acquired, false);
  assert.equal(r2.id, r1.id);
  await assert.rejects(
    () => adapter.reserveManualIntent(baseIntent.intentId, 'b'.repeat(64), 'owner-1'),
    (err) => err.message === 'CLOSE_PAYLOAD_CHANGED'
  );

  // 7. writeThaiMedAuth: update, replay, conflict, and missing visit_pttype insert fallback
  await adapter.record({ id: r1.id, owner: 'owner-1', simulated: false, zone: 'production', state: 'confirmed', seq: '547999', code: 'EP9999999999' });
  const w1 = await writeThaiMedAuth(db, {
    closure: { id: r1.id, state: 'confirmed', zone: 'production', hcode: '05080', visit_number: '691225140000', seq: '547999', authen_code: 'EP9999999999' },
    personId: '0020117', hcode: '05080', allowProduction: true,
  });
  assert.equal(w1.status, 'written');
  assert.equal(w1.replayed, false);
  assert.equal(db.state.visitPttype[0].auth_code, 'EP9999999999');

  const wReplay = await writeThaiMedAuth(db, {
    closure: { id: r1.id, state: 'confirmed', zone: 'production', hcode: '05080', visit_number: '691225140000', seq: '547999', authen_code: 'EP9999999999' },
    personId: '0020117', hcode: '05080', allowProduction: true,
  });
  assert.equal(wReplay.replayed, true);

  await assert.rejects(
    () => writeThaiMedAuth(db, {
      closure: { id: r1.id, state: 'confirmed', zone: 'production', hcode: '05080', visit_number: '691225140000', seq: '547999', authen_code: 'EPOTHER' },
      personId: '0020117', hcode: '05080', allowProduction: true,
    }),
    (err) => err.message === 'EXISTING_AUTH_CODE_CONFLICT'
  );

  const dbNoVp = makeMockCloseDb({ cid: patientCid, includeVisitPttype: false });
  dbNoVp.state.closeLedger.push({ id: 'c2', state: 'confirmed', zone: 'production', hcode: '05080', vn: '691225140000', seq: '123', authen_code: 'EPINSERT123' });
  const wIns = await writeThaiMedAuth(dbNoVp, {
    closure: { id: 'c2', state: 'confirmed', zone: 'production', hcode: '05080', visit_number: '691225140000', seq: '123', authen_code: 'EPINSERT123' },
    personId: '0020117', hcode: '05080', allowProduction: true,
  });
  assert.equal(wIns.status, 'written');
  assert.equal(dbNoVp.state.visitPttype.length, 1);
  assert.equal(dbNoVp.state.visitPttype[0].auth_code, 'EPINSERT123');

  // 8. reconcile() Phase A + B + C & zero raw CID leakage in activity_logs
  const dbRec = makeMockCloseDb({ cid: patientCid, total: 350, pttype: '82' });
  const sourceRec = makeMockSource([
    {
      action: 'THAI_MED_CLOSE_INTENT',
      target_id: '0020117',
      details: JSON.stringify({
        intentId: '22222222-2222-4222-8222-222222222222',
        personId: '0020117',
        vn: '691225140000',
        screenDate: '2026-12-25',
        cardCidHash: hash,
        expectedAmount: 350,
        actorId: 'u1',
        state: 'pending',
      }),
    },
    {
      action: 'THAI_MED_HOSXP_SYNC',
      target_id: '0020117',
      details: JSON.stringify({
        status: 'synced',
        hosxpVn: '691225140000',
        screenDate: '2026-12-25',
        totalPrice: 350,
      }),
    },
  ]);
  const recSummary = await reconcile({
    source: sourceRec,
    db: dbRec,
    config: { NHSO_HCODE: '05080', NHSO_CLOSE_LIVE_ENABLED: 'true', NHSO_CLOSE_TOKEN: 'tok' },
    receipts: {},
    now: () => nowMs,
    resolveRecorderFn: async () => recorderCid,
    sendFn: async (input, opts) => {
      const res = await opts.ledger.reserveManualIntent(input.intentId, 'c'.repeat(64), 'own-rec');
      await opts.ledger.record({ id: res.id, owner: 'own-rec', simulated: false, zone: 'production', state: 'confirmed', seq: '777', code: 'EP777888' });
      return { status: 'confirmed', closureId: res.id, seq: '777', authenCode: 'EP777888' };
    },
    servicesConfig,
  });
  assert.equal(recSummary.thai_med_close_sent, 1);
  assert.equal(recSummary.thai_med_close_written, 1);
  assert.equal(recSummary.thai_med_close_observed, 0);
  for (const log of sourceRec.logs) {
    assert.ok(!String(log.details).includes(patientCid), 'Raw 13-digit CID leaked into activity_logs!');
  }

  // Phase C: observe manual HOSxP GUI close
  const dbObs = makeMockCloseDb({ cid: patientCid, total: 350, existingAuth: 'EPMANUAL1' });
  const sourceObs = makeMockSource([
    {
      action: 'THAI_MED_HOSXP_SYNC',
      target_id: '0020117',
      details: JSON.stringify({ status: 'synced', hosxpVn: '691225140000', screenDate: '2026-12-25', totalPrice: 350 }),
    },
  ]);
  const obsSummary = await reconcile({ source: sourceObs, db: dbObs, config: { NHSO_HCODE: '05080' }, now: () => nowMs });
  assert.equal(obsSummary.thai_med_close_observed, 1);
  assert.ok(sourceObs.logs.some((l) => l.action === 'THAI_MED_CLOSE_INTENT' && String(l.details).includes('EPMANUAL1')));

  // logThaiMedCloseState strips raw cardCid defensively
  const stripSource = makeMockSource();
  await logThaiMedCloseState(stripSource, { personId: '0020117', vn: '691225140000', cardCid: patientCid, state: 'pending' });
  assert.ok(!String(stripSource.logs[0].details).includes(patientCid));

  // 9. Static wiring & request route privacy guard
  assert.ok(fs.readFileSync(path.join(root, 'scripts/hosxp-fit-auto.cjs'), 'utf8').includes('nhso-thai-med-close.cjs'));
  const reqSrc = fs.readFileSync(path.join(root, 'app/api/close-rights/request/route.js'), 'utf8');
  assert.ok(reqSrc.includes("action: 'THAI_MED_CLOSE_INTENT'"));
  assert.ok(reqSrc.includes('cardCidHash'));

  // 10. Babel JSX parse & node --check
  for (const rel of [
    'components/CloseRightsReview.jsx',
    'app/thai-med/page.js',
    'components/ThaiMedHosxpQueue.jsx',
    'app/api/close-rights/readiness/route.js',
    'app/api/close-rights/request/route.js',
    'app/api/thai-med/route.js',
  ]) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    babel.parseSync(src, { filename: rel, presets: [require.resolve('next/babel')] });
  }

  for (const rel of [
    'scripts/hosxp-thai-med-auth-writeback.cjs',
    'scripts/nhso-thai-med-close.cjs',
    'scripts/hosxp-thai-med-writer.cjs',
    'scripts/hosxp-thai-med-preflight.cjs',
    'scripts/hosxp-fit-auto.cjs',
  ]) {
    execFileSync(process.execPath, ['--check', path.join(root, rel)]);
  }

  console.log('PASS: hosxp-thai-med-phase3');
}

runTests().catch((err) => {
  console.error('FAIL:', err);
  process.exitCode = 1;
});
