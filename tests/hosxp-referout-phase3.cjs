const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');
const { resolveConfig } = require('../scripts/hosxp-referout-config.cjs');
const { verify } = require('../scripts/hosxp-referout-preflight.cjs');
const { maskCid, writeReferout } = require('../scripts/hosxp-referout-writer.cjs');
const { writeEnabled, formatConflictMessage } = require('../scripts/hosxp-referout-import.cjs');
const { reconcile } = require('../scripts/hosxp-referout-auto.cjs');

function makeValidCid(prefix12) {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(prefix12[i]) * (13 - i);
  return `${prefix12}${(11 - (sum % 11)) % 10}`;
}

function makeMockDb(initial = {}) {
  const state = {
    serials: {
      referout_id: 50,
      o_refer_number: 257,
      ...(initial.serials || {}),
    },
    patients: (initial.patients || []).map((p) => ({ ...p })),
    ovsts: (initial.ovsts || []).map((o) => ({ ...o })),
    ovstdiags: (initial.ovstdiags || []).map((d) => ({ ...d })),
    referouts: (initial.referouts || []).map((r) => ({ ...r })),
    ledger: [],
    snapshot: null,
  };

  function clone() {
    return JSON.parse(
      JSON.stringify({
        serials: state.serials,
        referouts: state.referouts,
        ledger: state.ledger,
      })
    );
  }

  function parseInsert(sql, params) {
    const m = sql.match(/INSERT INTO `([^`]+)` \(([^)]+)\) VALUES/i);
    assert.ok(m, `Unexpected INSERT SQL: ${sql}`);
    const table = m[1];
    const cols = m[2].split(',').map((c) => c.trim().replace(/^`|`$/g, ''));
    const row = {};
    cols.forEach((col, i) => {
      row[col] = params[i];
    });
    return { table, row };
  }

  return {
    state,
    async beginTransaction() {
      state.snapshot = clone();
    },
    async commit() {
      state.snapshot = null;
    },
    async rollback() {
      if (state.snapshot) {
        Object.assign(state, state.snapshot);
        state.snapshot = null;
      }
    },
    async query() {
      return [[]];
    },
    async execute(sql, params = []) {
      const s = String(sql).trim();
      if (/^SELECT GET_LOCK/i.test(s)) return [[{ ok: 1 }]];
      if (/^SELECT RELEASE_LOCK/i.test(s)) return [[{ ok: 1 }]];

      if (/^SELECT \* FROM survey_referout_import_ledger WHERE person_id=\? AND referral_type=\?/i.test(s)) {
        return [
          state.ledger.filter(
            (r) => r.person_id === params[0] && r.referral_type === params[1]
          ),
        ];
      }
      if (/^DELETE FROM survey_referout_import_ledger WHERE ledger_key=\?/i.test(s)) {
        state.ledger = state.ledger.filter((r) => r.ledger_key !== params[0]);
        return [{ affectedRows: 1 }];
      }
      if (/^SELECT referout_id, refer_number FROM referout WHERE referout_id=\?/i.test(s)) {
        return [state.referouts.filter((r) => Number(r.referout_id) === Number(params[0]))];
      }
      if (/^SELECT referout_id, refer_number FROM referout WHERE vn=\?/i.test(s)) {
        return [state.referouts.filter((r) => r.vn === params[0])];
      }
      if (/^SELECT count\(\*\) n FROM referout WHERE referout_id=\?/i.test(s)) {
        return [[{ n: state.referouts.filter((r) => Number(r.referout_id) === Number(params[0])).length }]];
      }
      if (/^SELECT hn, fname, lname, pttype FROM patient WHERE cid=\?/i.test(s)) {
        return [state.patients.filter((r) => r.cid === params[0])];
      }
      if (/^SELECT vn, hn, vstdate, vsttime, doctor, main_dep, pttype FROM ovst WHERE vn=\? AND hn=\?/i.test(s)) {
        return [state.ovsts.filter((r) => r.vn === params[0] && r.hn === params[1])];
      }
      if (/^SELECT vn, hn, vstdate, vsttime, doctor, main_dep, pttype FROM ovst WHERE hn=\? AND vstdate=\?/i.test(s)) {
        return [state.ovsts.filter((r) => r.hn === params[0] && r.vstdate === params[1])];
      }
      if (/^SELECT icd10 FROM ovstdiag WHERE vn=\? AND diagtype='1'/i.test(s)) {
        return [state.ovstdiags.filter((r) => r.vn === params[0] && String(r.diagtype) === '1')];
      }
      if (/^SELECT serial_no FROM serial WHERE name=\? FOR UPDATE/i.test(s)) {
        const name = params[0];
        if (!(name in state.serials)) return [[]];
        return [[{ serial_no: state.serials[name] }]];
      }
      if (/^UPDATE serial SET serial_no=\? WHERE name=\?/i.test(s)) {
        state.serials[params[1]] = Number(params[0]);
        return [{ affectedRows: 1 }];
      }
      if (/^INSERT INTO/i.test(s)) {
        const { table, row } = parseInsert(s, params);
        if (table === 'referout') state.referouts.push(row);
        else if (table === 'survey_referout_import_ledger') state.ledger.push(row);
        else throw new Error(`Unhandled table: ${table}`);
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unhandled SQL in mock DB: ${s}`);
    },
  };
}

async function runTests() {
  // 1. DDL cleanliness
  const ddl = fs.readFileSync(path.join(root, 'scripts/hosxp-referout-ledger.sql'), 'utf8');
  assert.ok(!ddl.includes('--'));
  assert.ok(!ddl.includes(';'));
  assert.ok(ddl.includes('CREATE TABLE IF NOT EXISTS survey_referout_import_ledger'));
  assert.ok(ddl.includes('UNIQUE KEY survey_referout_vn_type (vn, referral_type)'));
  assert.ok(ddl.includes('ENGINE=InnoDB'));

  // 2. Preflight verify()
  const cfg = resolveConfig();
  const baseCatalog = {
    serials: [
      { name: 'referout_id', serial_no: 50 },
      { name: 'o_refer_number', serial_no: 257 },
    ],
    maxReferoutId: 50,
    maxReferNumber: 257,
    hospcodes: [{ hospcode: '10708', name: 'โรงพยาบาลร้อยเอ็ด' }],
    rfrcsList: [{ rfrcs: '1', name: 'วินิจฉัย ชันสูตร / ส่งต่อ' }],
    referCauses: [{ id: 2, name: 'ตรวจชันสูตร' }],
    ledgerInstalled: true,
  };
  assert.equal(verify(baseCatalog, cfg).readyToWrite, true);
  assert.deepEqual(verify({ ...baseCatalog, ledgerInstalled: false }, cfg).issues, [
    'LEDGER_NOT_INSTALLED',
  ]);
  const lag = verify(
    {
      ...baseCatalog,
      serials: [
        { name: 'referout_id', serial_no: 40 },
        { name: 'o_refer_number', serial_no: 250 },
      ],
    },
    cfg
  );
  assert.equal(lag.catalogVerified, false);
  assert.ok(lag.issues.includes('SERIAL_BEHIND_MAX:referout_id'));
  assert.ok(lag.issues.includes('SERIAL_BEHIND_MAX:o_refer_number'));
  assert.ok(verify({ ...baseCatalog, hospcodes: [] }, cfg).issues.includes('MISSING_REFER_HOSPCODE:10708'));

  // 3. Write flag guard
  assert.equal(writeEnabled({}, ['--write', '--confirm-referout-write']), false);
  assert.equal(writeEnabled({ HOSXP_IMPORT_ENABLED: 'true' }, ['--write']), false);
  assert.equal(
    writeEnabled({ HOSXP_IMPORT_ENABLED: 'true' }, ['--write', '--confirm-referout-write']),
    true
  );

  const cid = makeValidCid('145990034410');
  assert.equal(maskCid(cid), `1-xxxx-xxxxx-xx-${cid[12]}`);

  // 4A. FIT Positive -> writes referout + ledger
  {
    const db = makeMockDb({
      patients: [{ hn: '0006424', cid, fname: 'กฤตพล', lname: 'ทดสอบ', pttype: 'PP' }],
      ovsts: [{ vn: '691225100001', hn: '0006424', vstdate: '2026-12-25', vsttime: '10:00:01', doctor: '0026', main_dep: '002', pttype: 'PP' }],
      ovstdiags: [{ vn: '691225100001', diagtype: '1', icd10: 'Z121' }],
    });
    const res = await writeReferout(db, {
      type: 'FIT',
      vn: '691225100001',
      person: { person_id: '0006424', cid, chronic: 'ความดันโลหิตสูง' },
      referral: { screenDate: '2026-12-25', appointmentDate: '2026-12-30' },
      now: () => new Date('2026-12-25T05:00:00Z'),
      cfg,
    });
    assert.equal(res.status, 'synced');
    assert.equal(res.referoutId, 51);
    assert.equal(res.referNumber, '258');
    assert.equal(res.replayed, false);
    assert.equal(db.state.referouts.length, 1);
    assert.equal(db.state.referouts[0].hospcode, '10708');
    assert.equal(db.state.referouts[0].refer_hospcode, '10708');
    assert.equal(db.state.referouts[0].rfrcs, '1');
    assert.equal(db.state.referouts[0].refer_cause, 2);
    assert.equal(db.state.referouts[0].pdx, 'Z121');
    assert.equal(db.state.referouts[0].update_moph_phr, 'Y');
    assert.equal(db.state.ledger.length, 1);
  }

  // 4B. HEP Positive (both HBV+ & HCV+) -> writes Z115 & pre_diagnosis
  {
    const db = makeMockDb({
      patients: [{ hn: '0006424', cid, fname: 'กฤตพล', lname: 'ทดสอบ', pttype: 'PP' }],
      ovsts: [{ vn: '691225110002', hn: '0006424', vstdate: '2026-12-25', vsttime: '11:00:02', doctor: '0026', main_dep: '002', pttype: 'PP' }],
      ovstdiags: [{ vn: '691225110002', diagtype: '1', icd10: 'Z115' }],
    });
    const res = await writeReferout(db, {
      type: 'HEP',
      vn: '691225110002',
      person: { person_id: '0006424', cid },
      referral: {
        screenDate: '2026-12-25',
        hbvPositive: true,
        hcvPositive: true,
        previousDoctor: 'อ.วิจัก',
      },
      now: () => new Date('2026-12-25T05:00:00Z'),
      cfg,
    });
    assert.equal(res.referoutId, 51);
    assert.equal(db.state.referouts[0].pdx, 'Z115');
    assert.equal(db.state.referouts[0].pre_diagnosis, 'HBsAg & Anti-HCV Positive');
    assert.ok(db.state.referouts[0].hpi.includes('Viral Load'));
    assert.ok(db.state.referouts[0].hpi.includes('อ.วิจัก'));
  }

  // 4C. Missing visit -> VISIT_VN_NOT_FOUND, zero serials consumed
  {
    const db = makeMockDb({
      patients: [{ hn: '0006424', cid, fname: 'กฤตพล', lname: 'ทดสอบ', pttype: 'PP' }],
    });
    await assert.rejects(
      () =>
        writeReferout(db, {
          type: 'FIT',
          vn: '691225999999',
          person: { person_id: '0006424', cid },
          referral: { screenDate: '2026-12-25' },
          cfg,
        }),
      (err) => err.message === 'VISIT_VN_NOT_FOUND'
    );
    assert.equal(db.state.serials.referout_id, 50);
    assert.equal(db.state.serials.o_refer_number, 257);
  }

  // 4D. Existing manual referout -> REFEROUT_ALREADY_EXISTS, zero serials consumed
  {
    const db = makeMockDb({
      patients: [{ hn: '0006424', cid, fname: 'กฤตพล', lname: 'ทดสอบ', pttype: 'PP' }],
      ovsts: [{ vn: '691225120003', hn: '0006424', vstdate: '2026-12-25', vsttime: '12:00:03', doctor: '0026', main_dep: '002', pttype: 'PP' }],
      referouts: [{ referout_id: 99, refer_number: '257', vn: '691225120003' }],
    });
    await assert.rejects(
      () =>
        writeReferout(db, {
          type: 'FIT',
          vn: '691225120003',
          person: { person_id: '0006424', cid },
          referral: { screenDate: '2026-12-25' },
          cfg,
        }),
      (err) => err.message === 'REFEROUT_ALREADY_EXISTS' && err.detail?.existingReferNumber === '257'
    );
    assert.ok(formatConflictMessage('REFEROUT_ALREADY_EXISTS', { existingReferNumber: '257' }).includes('257'));
    assert.equal(db.state.serials.referout_id, 50);
  }

  // 4E. Idempotent replay, REPLAY_PAYLOAD_CHANGED, and recovery if deleted in HOSxP
  {
    const db = makeMockDb({
      patients: [{ hn: '0006424', cid, fname: 'กฤตพล', lname: 'ทดสอบ', pttype: 'PP' }],
      ovsts: [{ vn: '691225130004', hn: '0006424', vstdate: '2026-12-25', vsttime: '13:00:04', doctor: '0026', main_dep: '002', pttype: 'PP' }],
      ovstdiags: [{ vn: '691225130004', diagtype: '1', icd10: 'Z121' }],
    });
    const payload = {
      type: 'FIT',
      vn: '691225130004',
      person: { person_id: '0006424', cid },
      referral: { screenDate: '2026-12-25', appointmentDate: '2026-12-30' },
      now: () => new Date('2026-12-25T05:00:00Z'),
      cfg,
    };
    const first = await writeReferout(db, payload);
    const replay = await writeReferout(db, payload);
    assert.equal(replay.replayed, true);
    assert.equal(replay.referoutId, first.referoutId);
    assert.equal(db.state.serials.referout_id, 51);

    await assert.rejects(
      () =>
        writeReferout(db, {
          ...payload,
          referral: { ...payload.referral, appointmentDate: '2027-01-05' },
        }),
      (err) => err.message === 'REPLAY_PAYLOAD_CHANGED'
    );

    // Simulate manual delete inside HOSxP -> re-imports cleanly
    db.state.referouts = [];
    const recovered = await writeReferout(db, payload);
    assert.equal(recovered.replayed, false);
    assert.equal(recovered.referoutId, 52);
  }

  // 5. Auto-reconciler
  {
    const seen = [];
    const r = await reconcile({
      source: {},
      config: {},
      held: new Set(['009']),
      limit: 5,
      fetchCandidatesFn: async () => ({
        candidates: [
          { personId: '009', type: 'FIT' },
          { personId: '001', type: 'FIT' },
          { personId: '002', type: 'HEP' },
        ],
      }),
      runImportFn: async (_cfg, args) => {
        seen.push(args);
        if (args[0] === '--person=001') return { mode: 'write', importedCount: 1, conflictCount: 0 };
        return { mode: 'write', importedCount: 0, conflictCount: 1 };
      },
    });
    assert.equal(seen.length, 2);
    assert.deepEqual(seen[0], ['--person=001', '--type=FIT', '--write', '--confirm-referout-write']);
    assert.deepEqual(r, { referout_imported: 1, referout_conflicts: 1 });
  }

  // 6. Static safety guards & Babel parse checks
  const preflightSrc = fs.readFileSync(path.join(root, 'scripts/hosxp-referout-preflight.cjs'), 'utf8');
  const importSrc = fs.readFileSync(path.join(root, 'scripts/hosxp-referout-import.cjs'), 'utf8');
  const autoSrc = fs.readFileSync(path.join(root, 'scripts/hosxp-fit-auto.cjs'), 'utf8');
  assert.ok(preflightSrc.includes('SET NAMES utf8mb4'));
  assert.ok(importSrc.includes('SET NAMES utf8mb4'));
  assert.ok(autoSrc.includes('hosxp-referout-auto.cjs'));

  const logCalls = importSrc.match(/await logSyncStatus\([\s\S]*?\}\);/g) || [];
  assert.ok(logCalls.length >= 2);
  for (const call of logCalls) {
    assert.ok(!/\bcid\s*:/.test(call), `Raw cid found in logSyncStatus: ${call}`);
  }

  for (const rel of ['app/api/screening-referral/route.js', 'components/ReferralFollowupTracker.jsx']) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    babel.parseSync(src, { filename: rel, presets: [require.resolve('next/babel')] });
  }

  execFileSync(process.execPath, ['--check', path.join(root, 'scripts/hosxp-referout-import.cjs')]);
  execFileSync(process.execPath, ['--check', path.join(root, 'scripts/hosxp-referout-preflight.cjs')]);
  execFileSync(process.execPath, ['--check', path.join(root, 'scripts/hosxp-referout-auto.cjs')]);

  console.log('PASS: hosxp-referout-phase3');
}

runTests().catch((err) => {
  console.error('FAIL:', err);
  process.exitCode = 1;
});
