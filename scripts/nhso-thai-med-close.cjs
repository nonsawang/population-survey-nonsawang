const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { requestFor } = require('./nhso-close-rights.cjs');
const { sendProduction } = require('./nhso-close-production.cjs');
const { resolveCloseService } = require('./nhso-close-service-config.cjs');
const defaultServicesConfig = require('../config/nhso-close-services.json');
const { resolveRecorder } = require('./nhso-recorder.cjs');
const { readHosxpNhsoToken } = require('./nhso-close-live-loader.cjs');
const { writeThaiMedAuth } = require('./hosxp-thai-med-auth-writeback.cjs');

const VALID_MAIN_INSCL = new Set(['UCS', 'WEL', 'OFC', 'LGO', 'SSS', 'OTH', 'COR']);

function cleanCid(raw) {
  return String(raw || '').replace(/\D/g, '');
}

function cidHash(raw) {
  const digits = cleanCid(raw);
  if (!/^\d{13}$/.test(digits)) return '';
  return createHash('sha256').update(digits).digest('hex');
}

function maskCid(raw) {
  const digits = cleanCid(raw);
  if (!/^\d{13}$/.test(digits)) return '****';
  return `${digits[0]}-xxxx-xxxxx-xx-${digits[12]}`;
}

function bangkokDate(now = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(now));
}

function bangkokStamp(now = Date.now()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(now))
      .map((x) => [x.type, x.value])
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

function parseJsonSafe(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

async function loadThaiMedCloseInput({
  db,
  intent,
  config,
  now = Date.now(),
  allowPatientEntitlementFallback = false,
  servicesConfig = defaultServicesConfig,
}) {
  const hasIdentityProof = Boolean(intent?.cardCidHash || intent?.cardCid);
  if (
    !intent?.intentId ||
    !intent?.personId ||
    !intent?.vn ||
    !intent?.screenDate ||
    !hasIdentityProof
  ) {
    throw Error('THAI_MED_CLOSE_INTENT_INVALID');
  }

  const [ledgerRows] = await db.execute(
    'SELECT vn, person_id, screen_date, total_price, health_med_service_id FROM survey_thai_med_import_ledger WHERE vn=? AND person_id=?',
    [intent.vn, String(intent.personId).trim()]
  );
  if (
    !Array.isArray(ledgerRows) ||
    ledgerRows.length !== 1 ||
    String(ledgerRows[0].screen_date || '').slice(0, 10) !== intent.screenDate
  ) {
    throw Error('LIVE_VISIT_MISMATCH_OR_ALREADY_CLOSED');
  }

  const expectedTotal = Number(Number(ledgerRows[0].total_price).toFixed(2));
  if (!Number.isFinite(expectedTotal) || expectedTotal <= 0) {
    throw Error('LIVE_VISIT_MISMATCH_OR_ALREADY_CLOSED');
  }
  if (
    intent.expectedAmount !== undefined &&
    intent.expectedAmount !== null &&
    Math.abs(Number(intent.expectedAmount) - expectedTotal) >= 0.005
  ) {
    throw Error('LIVE_VISIT_MISMATCH_OR_ALREADY_CLOSED');
  }

  const [ovstRows] = await db.execute(
    `SELECT o.vn, o.hn, o.vstdate, o.vsttime, o.pttype, p.cid,
      (SELECT COUNT(*) FROM nhso_confirm_privilege c WHERE c.vn=o.vn AND c.nhso_status='Y') closed,
      (SELECT COALESCE(SUM(f.sum_price),0) FROM opitemrece f WHERE f.vn=o.vn) total,
      (SELECT COUNT(*) FROM health_med_service h WHERE h.vn=o.vn) hms_cnt
     FROM ovst o JOIN patient p ON p.hn=o.hn WHERE o.vn=?`,
    [intent.vn]
  );
  const row = ovstRows[0];
  const liveCid = cleanCid(row?.cid);
  const liveHash = cidHash(liveCid);
  if (
    ovstRows.length !== 1 ||
    !/^\d{13}$/.test(liveCid) ||
    (intent.cardCidHash && liveHash !== String(intent.cardCidHash).trim().toLowerCase()) ||
    (intent.cardCid && liveCid !== cleanCid(intent.cardCid)) ||
    String(row.vstdate || '').slice(0, 10) !== intent.screenDate ||
    !String(row.pttype || '').trim() ||
    Number(row.closed) !== 0 ||
    Number(row.hms_cnt) < 1 ||
    Math.abs(Number(row.total) - expectedTotal) >= 0.005
  ) {
    throw Error('LIVE_VISIT_MISMATCH_OR_ALREADY_CLOSED');
  }

  const [amounts] = await db.execute(
    'SELECT paid_money, uc_money, income FROM vn_stat WHERE vn=?',
    [intent.vn]
  );
  if (
    amounts.length !== 1 ||
    Number(amounts[0].paid_money || 0) !== 0 ||
    Math.abs(Number(amounts[0].uc_money) - expectedTotal) >= 0.005 ||
    Math.abs(Number(amounts[0].income) - expectedTotal) >= 0.005
  ) {
    throw Error('LIVE_AMOUNT_SPLIT_MISMATCH');
  }

  let [rights] = await db.execute(
    "SELECT DISTINCT maininscl FROM nhso_authencode WHERE pid=? AND created_date>=? AND created_date<DATE_ADD(?,INTERVAL 1 DAY) AND maininscl IS NOT NULL AND maininscl<>''",
    [liveCid, intent.screenDate, intent.screenDate]
  );
  if ((!rights || rights.length === 0) && allowPatientEntitlementFallback) {
    const [ptRows] = await db.execute(
      "SELECT DISTINCT COALESCE(NULLIF(TRIM(t.hipdata_code),''),NULLIF(TRIM(t.nhso_code),''),TRIM(p.pttype)) AS maininscl FROM patient p LEFT JOIN pttype t ON t.pttype=p.pttype WHERE p.cid=?",
      [liveCid]
    );
    if (ptRows?.length === 1 && VALID_MAIN_INSCL.has(ptRows[0].maininscl)) {
      rights = ptRows;
    }
  }
  if (!rights || rights.length !== 1 || !VALID_MAIN_INSCL.has(rights[0].maininscl)) {
    throw Error('SAME_DAY_ENTITLEMENT_REQUIRED');
  }

  const claimServiceCode = resolveCloseService(servicesConfig, {
    hcode: config.hcode,
    zone: 'production',
    screeningType: 'THAI_MED',
  });
  const serviceDateTime = Date.parse(`${intent.screenDate}T${row.vsttime}+07:00`);
  const input = {
    zone: 'production',
    intentId: intent.intentId,
    token: config.token,
    hcode: config.hcode,
    department: config.department || { code: '014', name: 'ห้องตรวจโรค' },
    sourceId: config.sourceId,
    personalId: liveCid,
    recorderPid: config.recorders?.[intent.actorId],
    visitNumber: intent.vn,
    claimServiceCode,
    mainInsclCode: rights[0].maininscl,
    serviceDateTime,
    invoiceDateTime: serviceDateTime,
    totalAmount: expectedTotal,
    paidAmount: 0,
    privilegeAmount: expectedTotal,
  };

  requestFor({ ...input, transactionId: `${config.hcode}validation` }, { allowProduction: true, now });
  return { input, ledgerRow: ledgerRows[0], totalAmount: expectedTotal, pttype: String(row.pttype).trim() };
}

function hosxpCloseLedgerAdapter(db, { intent, input, now = () => Date.now() }) {
  return {
    reserveManualIntent: async (intentId, hash, owner) => {
      if (intentId !== intent.intentId || intentId !== input.intentId) {
        throw Error('INTENT_MISMATCH');
      }
      const lock = `survey-thai-med-close:${input.visitNumber}`;
      const [[acquired]] = await db.execute('SELECT GET_LOCK(?,5) ok', [lock]);
      if (Number(acquired.ok) !== 1) throw Error('CLOSE_LEDGER_BUSY');

      let committed = false;
      try {
        await db.beginTransaction();
        const [existing] = await db.execute(
          'SELECT id, transaction_id, request_hash, state, seq, authen_code FROM survey_thai_med_close_ledger WHERE intent_id=? OR (zone=? AND hcode=? AND vn=? AND service_code=?) FOR UPDATE',
          [intentId, 'production', input.hcode, input.visitNumber, input.claimServiceCode]
        );
        if (existing.length > 0) {
          if (existing[0].request_hash !== hash) throw Error('CLOSE_PAYLOAD_CHANGED');
          await db.commit();
          committed = true;
          return {
            id: existing[0].id,
            transactionId: existing[0].transaction_id,
            acquired: false,
          };
        }

        const id = randomUUID();
        const transactionId = randomUUID();
        const stamp = bangkokStamp(now());
        await db.execute(
          'INSERT INTO survey_thai_med_close_ledger (id,intent_id,person_id,zone,hcode,vn,service_code,request_hash,transaction_id,owner_id,state,total_amount,seq,authen_code,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          [
            id,
            intentId,
            String(intent.personId),
            'production',
            input.hcode,
            input.visitNumber,
            input.claimServiceCode,
            hash,
            transactionId,
            owner,
            'reserved',
            input.totalAmount,
            null,
            null,
            stamp,
            stamp,
          ]
        );
        await db.commit();
        committed = true;
        return { id, transactionId, acquired: true };
      } finally {
        if (!committed) await db.rollback().catch(() => {});
        await db.execute('SELECT RELEASE_LOCK(?)', [lock]).catch(() => {});
      }
    },
    record: async (r) => {
      if (
        r.simulated !== false ||
        r.zone !== 'production' ||
        !['confirmed', 'outcome_unknown'].includes(r.state)
      ) {
        throw Error('PRODUCTION_EVIDENCE_REQUIRED');
      }
      const [res] = await db.execute(
        'UPDATE survey_thai_med_close_ledger SET state=?, seq=?, authen_code=?, updated_at=? WHERE id=? AND owner_id=?',
        [r.state, r.seq || null, r.code || null, bangkokStamp(now()), r.id, r.owner]
      );
      if (res.affectedRows !== 1) throw Error('CLOSE_LEDGER_RECORD_MISMATCH');
      return { id: r.id, state: r.state };
    },
  };
}

async function processThaiMedCloseIntent({
  client,
  db,
  intent,
  config,
  receipts,
  enabled = false,
  allowAnyPermittedStaff = false,
  allowPatientEntitlementFallback = false,
  servicesConfig = defaultServicesConfig,
  fetchImpl = globalThis.fetch,
  now = Date.now(),
  resolveRecorderFn = resolveRecorder,
  sendFn = sendProduction,
}) {
  if (enabled !== true) throw Error('PRODUCTION_DISABLED');
  const recorderPid = await resolveRecorderFn(client, intent.actorId, { allowAnyPermittedStaff });
  const { input } = await loadThaiMedCloseInput({
    db,
    intent,
    config: { ...config, recorders: { [intent.actorId]: recorderPid } },
    now,
    allowPatientEntitlementFallback,
    servicesConfig,
  });
  return sendFn(input, {
    enabled: true,
    receipts,
    ledger: hosxpCloseLedgerAdapter(db, { intent, input, now: () => now }),
    fetchImpl,
    now,
  });
}

async function logThaiMedCloseState(source, details, actorUsername = 'lan-thai-med-close') {
  const pid = String(details?.personId || '').trim();
  if (!pid) throw Error('PERSON_ID_REQUIRED');
  // Never store raw 13-digit patient CID in activity_logs.
  const { cardCid: _drop, ...safe } = details || {};
  const { error } = await source.from('activity_logs').insert([
    {
      user_id: safe.actorId || null,
      username: actorUsername,
      action: 'THAI_MED_CLOSE_INTENT',
      target_id: pid,
      details: JSON.stringify(safe),
    },
  ]);
  if (error) throw Error('THAI_MED_CLOSE_LOG_FAILED');
}

async function reconcile({
  source,
  db,
  config,
  closeLimit = 10,
  receipts: injectedReceipts = null,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  resolveRecorderFn = resolveRecorder,
  sendFn = sendProduction,
  servicesConfig = defaultServicesConfig,
} = {}) {
  const summary = {
    thai_med_close_sent: 0,
    thai_med_close_written: 0,
    thai_med_close_observed: 0,
  };
  if (!source || !db) return summary;

  const [closeTbl] = await db.execute(
    "SELECT table_name, engine FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='survey_thai_med_close_ledger'"
  );
  if (
    !Array.isArray(closeTbl) ||
    closeTbl.length !== 1 ||
    String(closeTbl[0].engine || closeTbl[0].ENGINE || '') !== 'InnoDB'
  ) {
    return { ...summary, thai_med_close_blocked: 'CLOSE_LEDGER_NOT_INSTALLED' };
  }

  const hcode = config?.NHSO_HCODE || '05080';
  const currentNow = now();
  const today = bangkokDate(currentNow);

  const { data: intentLogs, error: intentErr } = await source
    .from('activity_logs')
    .select('id,target_id,details,username,created_at')
    .eq('action', 'THAI_MED_CLOSE_INTENT')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(500);
  if (intentErr) throw Error('THAI_MED_CLOSE_QUEUE_READ_FAILED');

  const latestByKey = new Map();
  const terminalIntentIds = new Set();
  const terminalPersonDates = new Set();
  for (const row of intentLogs || []) {
    const pid = String(row.target_id || '').trim();
    const parsed = parseJsonSafe(row.details);
    if (!pid || !parsed) continue;
    const rowState = String(parsed.state || '').trim();
    const rowDate = String(parsed.screenDate || '').trim().slice(0, 10);
    const rowKind = String(parsed.serviceKind || '').trim().toLowerCase() === 'herbal' ? 'herbal' : 'massage';
    if (['confirmed', 'written', 'reconcile', 'manual_hosxp'].includes(rowState)) {
      if (parsed.intentId) terminalIntentIds.add(String(parsed.intentId));
      if (rowDate) terminalPersonDates.add(`${pid}::${rowDate}::${rowKind}`);
    }
    const isAwaiting = Boolean(!parsed.vn && parsed.awaitingVn === true && rowDate === today);
    if (!parsed.vn && !isAwaiting) continue;
    const key = isAwaiting ? `${pid}::AWAITING_VN::${rowDate}::${rowKind}` : `${pid}::${parsed.vn}`;
    if (!latestByKey.has(key)) {
      latestByKey.set(key, {
        ...parsed,
        personId: pid,
        serviceKind: rowKind,
        screenDate: rowDate || parsed.screenDate,
        awaitingVn: isAwaiting,
        updatedAt: parsed.updatedAt || row.created_at || null,
      });
    }
  }

  // Phase A: Send pending same-day THAI_MED close intents when live closing is enabled and token exists.
  let token = String(config?.NHSO_CLOSE_TOKEN || config?.NHSO_TOKEN || '').trim();
  if (!token) token = await readHosxpNhsoToken(db);
  const liveEnabled = config?.NHSO_CLOSE_LIVE_ENABLED === 'true' && Boolean(token);

  const maxClose = Math.min(10, Math.max(1, Number(closeLimit) || 10));
  const pendingIntents = [...latestByKey.values()]
    .filter((i) => {
      if (i.state !== 'pending' || i.screenDate !== today) return false;
      if (i.intentId && terminalIntentIds.has(String(i.intentId))) return false;
      if (i.awaitingVn && terminalPersonDates.has(`${i.personId}::${i.screenDate}::${i.serviceKind || 'massage'}`)) return false;
      return true;
    })
    .slice(0, maxClose);

  if (liveEnabled && pendingIntents.length > 0) {
    let receipts = injectedReceipts;
    if (!receipts) {
      const { protectedKey } = require('./nhso-receipt-key.cjs');
      const { receiptStore } = require('./nhso-close-receipts.cjs');
      const baseDir = path.join(
        process.env.LOCALAPPDATA || path.join(__dirname, '..'),
        'Nonsawang',
        'CloseRights'
      );
      const key = protectedKey(path.join(baseDir, 'production-receipt.key.dpapi'));
      receipts = receiptStore(path.join(baseDir, 'production-receipts'), key, { production: true });
    }

    for (const intent of pendingIntents) {
      try {
        let resolvedIntent = intent;
        if (!intent.vn && intent.awaitingVn) {
          const isHerbal = intent.serviceKind === 'herbal';
          const sql = isHerbal
            ? 'SELECT vn, total_price FROM survey_thai_med_import_ledger WHERE person_id=? AND screen_date=? AND operation_count=0 AND drug_count>0 ORDER BY imported_at DESC LIMIT 1'
            : 'SELECT vn, total_price FROM survey_thai_med_import_ledger WHERE person_id=? AND screen_date=? AND operation_count>0 ORDER BY imported_at DESC LIMIT 1';
          const [ldg] = await db.execute(sql, [String(intent.personId).trim(), intent.screenDate]);
          if (!Array.isArray(ldg) || !ldg[0]?.vn) {
            continue;
          }
          resolvedIntent = {
            ...intent,
            vn: String(ldg[0].vn),
            awaitingVn: false,
            expectedAmount: Number(Number(ldg[0].total_price).toFixed(2)),
          };
        }
        const res = await processThaiMedCloseIntent({
          client: source,
          db,
          intent: resolvedIntent,
          config: {
            hcode,
            token,
            department: { code: '014', name: 'ห้องตรวจโรค' },
            sourceId: config?.NHSO_SOURCE_ID || 'HOSxP_PCU_05080',
          },
          receipts,
          enabled: true,
          allowAnyPermittedStaff: true,
          allowPatientEntitlementFallback: true,
          servicesConfig,
          fetchImpl,
          now: currentNow,
          resolveRecorderFn,
          sendFn,
        });
        if (res.status === 'confirmed') {
          await logThaiMedCloseState(source, {
            ...resolvedIntent,
            state: 'confirmed',
            awaitingVn: false,
            closureId: res.closureId || null,
            seq: res.seq || resolvedIntent.seq || null,
            authenCode: res.authenCode || resolvedIntent.authenCode || null,
            updatedAt: new Date(currentNow).toISOString(),
          });
          latestByKey.set(`${resolvedIntent.personId}::${resolvedIntent.vn}`, {
            ...resolvedIntent,
            state: 'confirmed',
            closureId: res.closureId || null,
          });
          summary.thai_med_close_sent += 1;
        } else if (res.status === 'outcome_unknown') {
          await logThaiMedCloseState(source, {
            ...resolvedIntent,
            state: 'reconcile',
            awaitingVn: false,
            closureId: res.closureId || null,
            updatedAt: new Date(currentNow).toISOString(),
          });
          latestByKey.set(`${resolvedIntent.personId}::${resolvedIntent.vn}`, {
            ...resolvedIntent,
            state: 'reconcile',
            closureId: res.closureId || null,
          });
        }
      } catch (err) {
        const safeCode =
          typeof err?.message === 'string' && /^[A-Z][A-Z0-9_]{1,80}$/.test(err.message)
            ? err.message
            : 'THAI_MED_CLOSE_FAILED';
        summary.thai_med_close_last_error = safeCode;
      }
    }
  }

  // Phase B: Write confirmed NHSO closure authen_code back to HOSxP visit_pttype.auth_code.
  const [confirmedRows] = await db.execute(
    "SELECT id, intent_id, person_id, zone, hcode, vn, service_code, total_amount, seq, authen_code FROM survey_thai_med_close_ledger WHERE state='confirmed' AND authen_code IS NOT NULL ORDER BY updated_at ASC LIMIT 20"
  );
  for (const row of confirmedRows || []) {
    try {
      const writeRes = await writeThaiMedAuth(db, {
        closure: {
          id: row.id,
          state: 'confirmed',
          zone: row.zone,
          hcode: row.hcode,
          visit_number: row.vn,
          seq: row.seq,
          authen_code: row.authen_code,
        },
        personId: row.person_id,
        hcode: row.hcode || hcode,
        allowProduction: row.zone === 'production',
        isolatedTestDatabase: row.zone === 'test',
      });
      if (writeRes.status === 'written') {
        const prev = latestByKey.get(`${row.person_id}::${row.vn}`) || {};
        await logThaiMedCloseState(source, {
          ...prev,
          intentId: row.intent_id,
          personId: row.person_id,
          vn: row.vn,
          closureId: row.id,
          state: 'written',
          seq: row.seq,
          authenCode: row.authen_code,
          totalAmount: Number(row.total_amount || prev.totalAmount || 0),
          updatedAt: new Date(currentNow).toISOString(),
        });
        latestByKey.set(`${row.person_id}::${row.vn}`, {
          ...prev,
          personId: row.person_id,
          vn: row.vn,
          state: 'written',
          authenCode: row.authen_code,
        });
        summary.thai_med_close_written += 1;
      }
    } catch {
      // Retry on next cycle.
    }
  }

  // Phase C: Observe manual HOSxP GUI close-rights (visit_pttype.auth_code filled directly in HOSxP).
  const { data: syncLogs } = await source
    .from('activity_logs')
    .select('target_id,details,created_at')
    .eq('action', 'THAI_MED_HOSXP_SYNC')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(200);

  const syncedByKey = new Map();
  for (const row of syncLogs || []) {
    const pid = String(row.target_id || '').trim();
    const parsed = parseJsonSafe(row.details);
    if (!pid || !parsed?.hosxpVn || parsed?.status !== 'synced') continue;
    const key = `${pid}::${parsed.hosxpVn}`;
    if (!syncedByKey.has(key)) {
      syncedByKey.set(key, {
        personId: pid,
        hosxpVn: parsed.hosxpVn,
        totalPrice: Number(parsed.totalPrice || 0),
        screenDate: String(parsed.screenDate || parsed.importedAt || '').slice(0, 10),
      });
    }
  }

  let observedChecked = 0;
  for (const s of syncedByKey.values()) {
    if (observedChecked >= 10) break;
    const existing = latestByKey.get(`${s.personId}::${s.hosxpVn}`);
    if (existing && ['written', 'manual_hosxp'].includes(existing.state)) continue;
    observedChecked += 1;
    try {
      const [vpRows] = await db.execute(
        "SELECT auth_code FROM visit_pttype WHERE vn=? AND auth_code IS NOT NULL AND auth_code<>'' LIMIT 1",
        [s.hosxpVn]
      );
      const authCode = String(vpRows?.[0]?.auth_code || '').trim();
      if (authCode) {
        await logThaiMedCloseState(source, {
          ...(existing || {}),
          intentId: existing?.intentId || randomUUID(),
          personId: s.personId,
          vn: s.hosxpVn,
          screenDate: existing?.screenDate || s.screenDate,
          state: 'manual_hosxp',
          authenCode: authCode,
          totalAmount: existing?.totalAmount || s.totalPrice || 0,
          updatedAt: new Date(currentNow).toISOString(),
        });
        summary.thai_med_close_observed += 1;
      }
    } catch {
      // Non-fatal observation failure.
    }
  }

  return summary;
}

module.exports = {
  cleanCid,
  cidHash,
  maskCid,
  bangkokDate,
  bangkokStamp,
  loadThaiMedCloseInput,
  hosxpCloseLedgerAdapter,
  processThaiMedCloseIntent,
  logThaiMedCloseState,
  reconcile,
};
