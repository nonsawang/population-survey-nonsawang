const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');
const tmClose = require('../scripts/nhso-thai-med-close.cjs');
const hepClose = require('../scripts/nhso-hep-close.cjs');

function makeValidCid(prefix12) {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(prefix12[i]) * (13 - i);
  return `${prefix12}${(11 - (sum % 11)) % 10}`;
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
          rows.forEach((r, idx) => logs.push({ id: logs.length + idx + 1, created_at: '2026-12-29T07:00:00.000Z', ...r }));
          return { error: null };
        },
      };
    },
  };
}

function makeThaiMedDb({ cid, vn = '691229140000', screenDate = '2026-12-29', total = 250 }) {
  const state = {
    importLedger: [{ vn, person_id: '0020117', screen_date: screenDate, total_price: total, health_med_service_id: 43760 }],
    closeLedger: [],
    ovst: [{ vn, hn: '0020117', vstdate: screenDate, vsttime: '14:00:00', pttype: '82', cid, hospmain: '10708', hospsub: '05080', pttypeno: 'ท82', staff: '0020' }],
    visitPttype: [{ vn, pttype: '82', auth_code: null, pttype_number: 1 }],
    vnStat: [{ vn, paid_money: 0, uc_money: total, income: total }],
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
      if (/table_name='survey_thai_med_close_ledger'/i.test(s)) {
        return [[{ table_name: 'survey_thai_med_close_ledger', engine: 'InnoDB' }]];
      }
      if (/table_name IN \('visit_pttype','ovst','survey_thai_med_import_ledger','survey_thai_med_close_ledger'\)/i.test(s)) {
        return [[{ ENGINE: 'InnoDB' }, { ENGINE: 'InnoDB' }, { ENGINE: 'InnoDB' }, { ENGINE: 'InnoDB' }]];
      }
      if (/SELECT vn, total_price FROM survey_thai_med_import_ledger WHERE person_id=\? AND screen_date=\?/i.test(s)) {
        return [state.importLedger.filter((r) => r.person_id === params[0] && r.screen_date === params[1])];
      }
      if (/SELECT vn, person_id, screen_date, total_price, health_med_service_id FROM survey_thai_med_import_ledger/i.test(s)) {
        return [state.importLedger.filter((r) => r.vn === params[0] && r.person_id === params[1])];
      }
      if (/SELECT vn, person_id FROM survey_thai_med_import_ledger/i.test(s)) {
        return [state.importLedger.filter((r) => r.vn === params[0] && r.person_id === params[1])];
      }
      if (/FROM ovst o JOIN patient p/i.test(s)) {
        return [state.ovst.filter((r) => r.vn === params[0]).map((r) => ({ ...r, closed: 0, total, hms_cnt: 1 }))];
      }
      if (/SELECT pttype, hospmain, hospsub, pttypeno, staff FROM ovst/i.test(s)) {
        return [state.ovst.filter((r) => r.vn === params[0])];
      }
      if (/SELECT paid_money, uc_money, income FROM vn_stat/i.test(s)) {
        return [state.vnStat.filter((r) => r.vn === params[0])];
      }
      if (/FROM nhso_authencode/i.test(s)) return [[{ maininscl: 'WEL' }]];
      if (/FROM survey_thai_med_close_ledger WHERE intent_id=\?/i.test(s)) {
        return [state.closeLedger.filter((r) => r.intent_id === params[0] || r.vn === params[3])];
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
        if (row) { row.state = 'written'; row.updated_at = params[0]; return [{ affectedRows: 1 }]; }
        return [{ affectedRows: 0 }];
      }
      if (/^SELECT auth_code FROM visit_pttype WHERE vn=\? AND pttype=\? FOR UPDATE/i.test(s)) {
        return [state.visitPttype.filter((r) => r.vn === params[0] && r.pttype === params[1])];
      }
      if (/^SELECT auth_code FROM visit_pttype WHERE vn=\? AND auth_code IS NOT NULL/i.test(s)) {
        return [state.visitPttype.filter((r) => r.vn === params[0] && r.auth_code)];
      }
      if (/^UPDATE visit_pttype SET auth_code=\?/i.test(s)) {
        const row = state.visitPttype.find((r) => r.vn === params[1] && r.pttype === params[2]);
        if (!row) return [{ affectedRows: 0 }];
        row.auth_code = params[0];
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unhandled SQL: ${s}`);
    },
  };
}

function makeHepDb({ cid, vn = '691229140100', screenDate = '2026-12-29' }) {
  const state = {
    importLedger: [
      { vn, person_id: '0020200', virus_type: 'HBV', lab_order_number: 99001, lab_result: 'Negative', fee_code: '3905559', screen_date: screenDate },
      { vn, person_id: '0020200', virus_type: 'HCV', lab_order_number: 99001, lab_result: 'Negative', fee_code: '3905560', screen_date: screenDate },
    ],
    closeLedger: [],
    ovst: [{ vn, hn: '0020200', vstdate: screenDate, vsttime: '14:01:00', pttype: 'PP', cid, hospmain: '10708', hospsub: '05080', pttypeno: '', staff: '0029' }],
    visitPttype: [{ vn, pttype: 'PP', auth_code: null, pttype_number: 1 }],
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
      if (/table_name='survey_hep_close_ledger'/i.test(s)) {
        return [[{ table_name: 'survey_hep_close_ledger', engine: 'InnoDB' }]];
      }
      if (/table_name IN \('visit_pttype','survey_hep_import_ledger','survey_hep_close_ledger'\)/i.test(s)) {
        return [[{ ENGINE: 'InnoDB' }, { ENGINE: 'InnoDB' }, { ENGINE: 'InnoDB' }]];
      }
      if (/SELECT vn, COUNT\(\*\) AS cnt FROM survey_hep_import_ledger WHERE person_id=\? AND screen_date=\?/i.test(s)) {
        const rows = state.importLedger.filter((r) => r.person_id === params[0] && r.screen_date === params[1]);
        return [rows.length ? [{ vn: rows[0].vn, cnt: rows.length }] : []];
      }
      if (/SELECT vn, person_id, virus_type, lab_order_number, lab_result, fee_code, screen_date FROM survey_hep_import_ledger/i.test(s)) {
        return [state.importLedger.filter((r) => r.vn === params[0] && r.person_id === params[1])];
      }
      if (/SELECT vn, person_id FROM survey_hep_import_ledger/i.test(s)) {
        return [state.importLedger.filter((r) => r.vn === params[0] && r.person_id === params[1])];
      }
      if (/FROM ovst o JOIN patient p/i.test(s)) {
        return [state.ovst.filter((r) => r.vn === params[0]).map((r) => ({ ...r, rights: 1, closed: 0, total: 100 }))];
      }
      if (/SELECT lab_items_code, lab_order_result FROM lab_order/i.test(s)) {
        return [[{ lab_items_code: 10215, lab_order_result: 'Negative' }, { lab_items_code: 10216, lab_order_result: 'Negative' }]];
      }
      if (/SELECT icode, qty, unitprice, sum_price FROM opitemrece/i.test(s)) {
        return [[{ icode: '3905559', qty: 1, unitprice: 50, sum_price: 50 }, { icode: '3905560', qty: 1, unitprice: 50, sum_price: 50 }]];
      }
      if (/SELECT paid_money, uc_money, income FROM vn_stat/i.test(s)) {
        return [[{ paid_money: 0, uc_money: 100, income: 100 }]];
      }
      if (/FROM nhso_authencode/i.test(s)) return [[{ maininscl: 'UCS' }]];
      if (/SELECT pttype, hospmain, hospsub, pttypeno, staff FROM ovst/i.test(s)) {
        return [state.ovst.filter((r) => r.vn === params[0])];
      }
      if (/FROM survey_hep_close_ledger WHERE intent_id=\?/i.test(s)) {
        return [state.closeLedger.filter((r) => r.intent_id === params[0] || r.vn === params[3])];
      }
      if (/^INSERT INTO survey_hep_close_ledger/i.test(s)) {
        state.closeLedger.push({
          id: params[0], intent_id: params[1], person_id: params[2], zone: params[3],
          hcode: params[4], vn: params[5], service_code: params[6], request_hash: params[7],
          transaction_id: params[8], owner_id: params[9], state: params[10], total_amount: params[11],
          seq: params[12], authen_code: params[13], created_at: params[14], updated_at: params[15],
        });
        return [{ affectedRows: 1 }];
      }
      if (/^UPDATE survey_hep_close_ledger SET state=\?, seq=\?, authen_code=\?, updated_at=\? WHERE id=\? AND owner_id=\?/i.test(s)) {
        const row = state.closeLedger.find((r) => r.id === params[4] && r.owner_id === params[5]);
        if (!row) return [{ affectedRows: 0 }];
        row.state = params[0]; row.seq = params[1]; row.authen_code = params[2]; row.updated_at = params[3];
        return [{ affectedRows: 1 }];
      }
      if (/^SELECT id, intent_id, person_id, zone, hcode, vn, service_code, total_amount, seq, authen_code FROM survey_hep_close_ledger WHERE state='confirmed'/i.test(s)) {
        return [state.closeLedger.filter((r) => r.state === 'confirmed' && r.authen_code)];
      }
      if (/^UPDATE survey_hep_close_ledger SET state='written'/i.test(s)) {
        const row = state.closeLedger.find((r) => r.id === params[1]);
        if (row) { row.state = 'written'; row.updated_at = params[0]; return [{ affectedRows: 1 }]; }
        return [{ affectedRows: 0 }];
      }
      if (/^SELECT auth_code FROM visit_pttype WHERE vn=\? AND pttype='PP' FOR UPDATE/i.test(s)) {
        return [state.visitPttype.filter((r) => r.vn === params[0] && r.pttype === 'PP')];
      }
      if (/^SELECT auth_code FROM visit_pttype WHERE vn=\? AND auth_code IS NOT NULL/i.test(s)) {
        return [state.visitPttype.filter((r) => r.vn === params[0] && r.auth_code)];
      }
      if (/^UPDATE visit_pttype SET auth_code=\? WHERE vn=\? AND pttype='PP'/i.test(s)) {
        const row = state.visitPttype.find((r) => r.vn === params[1] && r.pttype === 'PP');
        if (!row) return [{ affectedRows: 0 }];
        row.auth_code = params[0];
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unhandled HEP SQL: ${s}`);
    },
  };
}

async function run() {
  const tmMod = await import('../lib/thai-med-service.mjs');
  const hepMod = await import('../lib/hep-screening-hosxp.mjs');

  // 1. Parsers support awaitingVn intents with empty vn
  const tmParsed = tmMod.parseThaiMedCloseIntentRow({
    target_id: '0020117',
    details: JSON.stringify({ intentId: 'i-tm-1', vn: '', awaitingVn: true, screenDate: '2026-12-29', state: 'pending' }),
  });
  assert.ok(tmParsed);
  assert.equal(tmParsed.awaitingVn, true);
  assert.equal(tmParsed.vn, '');

  const hepParsed = hepMod.parseHepCloseIntentRow({
    target_id: '0020200',
    details: JSON.stringify({ intentId: 'i-hep-1', vn: '', awaitingVn: true, screenDate: '2026-12-29', state: 'pending' }),
  });
  assert.ok(hepParsed);
  assert.equal(hepParsed.awaitingVn, true);
  assert.equal(hepParsed.vn, '');

  // 2. Thai-Med reconcile resolves awaitingVn intent from ledger and closes + writes back in ONE pass
  const cid1 = makeValidCid('145990034410');
  const recorderCid = makeValidCid('145990099999');
  const tmDb = makeThaiMedDb({ cid: cid1, total: 250 });
  const tmSource = makeMockSource([
    {
      id: 1,
      action: 'THAI_MED_CLOSE_INTENT',
      target_id: '0020117',
      username: 'staff1',
      created_at: '2026-12-29T07:00:00.000Z',
      details: JSON.stringify({
        intentId: '00000000-0000-4000-8000-000000000001',
        personId: '0020117',
        vn: '',
        awaitingVn: true,
        screenDate: '2026-12-29',
        cardCidHash: tmClose.cidHash(cid1),
        expectedAmount: 250,
        actorId: 'actor-1',
        state: 'pending',
      }),
    },
  ]);

  let sentCount = 0;
  const fakeReceipts = { get: () => null, reserve() {}, record() {} };
  const tmRes = await tmClose.reconcile({
    source: tmSource,
    db: tmDb,
    config: { NHSO_HCODE: '05080', NHSO_CLOSE_LIVE_ENABLED: 'true', NHSO_CLOSE_TOKEN: 'tok-test-1234567890' },
    receipts: fakeReceipts,
    now: () => Date.parse('2026-12-29T07:01:00Z'),
    resolveRecorderFn: async () => recorderCid,
    sendFn: async (input) => {
      sentCount += 1;
      assert.equal(input.visitNumber, '691229140000');
      assert.equal(input.totalAmount, 250);
      tmDb.state.closeLedger.push({
        id: 'c1',
        intent_id: input.intentId,
        person_id: '0020117',
        zone: 'production',
        hcode: '05080',
        vn: input.visitNumber,
        service_code: input.claimServiceCode,
        total_amount: input.totalAmount,
        state: 'confirmed',
        seq: '550001',
        authen_code: 'EP9999999991',
      });
      return { status: 'confirmed', closureId: 'c1', seq: '550001', authenCode: 'EP9999999991' };
    },
  });
  assert.equal(sentCount, 1, `tmRes=${JSON.stringify(tmRes)}`);
  assert.equal(tmRes.thai_med_close_sent, 1);
  assert.equal(tmRes.thai_med_close_written, 1);
  assert.equal(tmDb.state.visitPttype[0].auth_code, 'EP9999999991');

  // Re-running reconcile must NOT re-send the already-closed awaitingVn intent
  const tmRes2 = await tmClose.reconcile({
    source: tmSource,
    db: tmDb,
    config: { NHSO_HCODE: '05080', NHSO_CLOSE_LIVE_ENABLED: 'true', NHSO_CLOSE_TOKEN: 'tok-test-1234567890' },
    receipts: fakeReceipts,
    now: () => Date.parse('2026-12-29T07:02:00Z'),
    resolveRecorderFn: async () => recorderCid,
    sendFn: async () => { throw new Error('MUST_NOT_RESEND'); },
  });
  assert.equal(tmRes2.thai_med_close_sent, 0);

  // 3. HEP reconcile resolves awaitingVn intent from ledger and closes + writes back in ONE pass
  const cid2 = makeValidCid('145990055511');
  const hepDb = makeHepDb({ cid: cid2 });
  const hepSource = makeMockSource([
    {
      id: 1,
      action: 'HEP_CLOSE_INTENT',
      target_id: '0020200',
      username: 'staff1',
      created_at: '2026-12-29T07:00:00.000Z',
      details: JSON.stringify({
        intentId: '00000000-0000-4000-8000-000000000002',
        personId: '0020200',
        vn: '',
        awaitingVn: true,
        screenDate: '2026-12-29',
        cardCid: cid2,
        expectedAmount: 100,
        actorId: 'actor-1',
        state: 'pending',
      }),
    },
  ]);
  const hepRes = await hepClose.reconcile({
    source: hepSource,
    db: hepDb,
    config: { NHSO_HCODE: '05080', NHSO_CLOSE_LIVE_ENABLED: 'true', NHSO_CLOSE_TOKEN: 'tok-test-1234567890' },
    receipts: fakeReceipts,
    now: () => Date.parse('2026-12-29T07:01:00Z'),
    resolveRecorderFn: async () => recorderCid,
    sendFn: async (input) => {
      assert.equal(input.visitNumber, '691229140100');
      assert.equal(input.totalAmount, 100);
      hepDb.state.closeLedger.push({
        id: 'c2',
        intent_id: input.intentId,
        person_id: '0020200',
        zone: 'production',
        hcode: '05080',
        vn: input.visitNumber,
        service_code: input.claimServiceCode,
        total_amount: input.totalAmount,
        state: 'confirmed',
        seq: '550002',
        authen_code: 'EP9999999992',
      });
      return { status: 'confirmed', closureId: 'c2', seq: '550002', authenCode: 'EP9999999992' };
    },
  });
  assert.equal(hepRes.hep_close_sent, 1, `hepRes=${JSON.stringify(hepRes)}`);
  assert.equal(hepRes.hep_close_written, 1);
  assert.equal(hepDb.state.visitPttype[0].auth_code, 'EP9999999992');

  // 4. Syntax & Babel parse checks on all modified files
  for (const rel of ['scripts/hosxp-fit-auto.cjs', 'scripts/fit-auto-launcher.cjs', 'scripts/nhso-thai-med-close.cjs', 'scripts/nhso-hep-close.cjs']) {
    execFileSync(process.execPath, ['--check', path.join(root, rel)]);
  }
  for (const rel of ['components/CloseRightsReview.jsx', 'app/thai-med/page.js', 'app/screening/page.js', 'app/api/close-rights/request/route.js', 'app/api/close-rights/readiness/route.js']) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    babel.parseSync(src, { filename: rel, presets: [require.resolve('next/babel')] });
  }

  console.log('PASS: fast-close-flow');
}

run().catch((err) => {
  console.error('FAIL:', err);
  process.exitCode = 1;
});
