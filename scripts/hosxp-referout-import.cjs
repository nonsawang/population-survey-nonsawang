#!/usr/bin/env node
// Explicit Referral -> HOSxP `referout` LAN connector (43-Files REFER_HISTORY).
// Default mode is strictly --dry-run (read-only). Actual writes require HOSXP_IMPORT_ENABLED=true,
// --write, --confirm-referout-write, catalog verification, ledger installation, and staff approval.
const path = require('node:path');
const mysql = require('mysql2/promise');
const { createClient } = require('@supabase/supabase-js');
const { readEnvFile } = require('./remote-card-station.cjs');
const { requireServiceKey, isAllowedSourceUrl } = require('./lan-service-key.cjs');
const { resolveConfig } = require('./hosxp-referout-config.cjs');
const { inspect } = require('./hosxp-referout-preflight.cjs');
const { maskCid, targetCheck, writeReferout } = require('./hosxp-referout-writer.cjs');
const { fetchIdentityLinksMap } = require('./hosxp-identity-link-helper.cjs');

const CONFLICT_LABELS_TH = Object.freeze({
  INVALID_REFERRAL_TYPE: 'ประเภทการส่งต่อต้องเป็น FIT หรือ HEP เท่านั้น',
  TEMP_PERSON_NOT_ALLOWED: 'ยังเป็นรหัสชั่วคราว P-... ต้องขึ้นทะเบียนและออก HN ใน HOSxP ก่อน',
  IDENTITY_LINK_CHANGED: 'ข้อมูลผูก HN ใน person_identity_links ไม่ตรงกับฐานข้อมูล HOSxP',
  INVALID_CID: 'เลขบัตรประชาชน 13 หลักไม่ถูกต้อง',
  PATIENT_NOT_FOUND: 'ไม่พบเลขบัตรประชาชนนี้ในตาราง patient ของ HOSxP',
  DUPLICATE_PATIENT_CID: 'พบเลขบัตรประชาชนซ้ำในตาราง patient ของ HOSxP',
  VISIT_VN_NOT_FOUND: 'ไม่พบ Visit (VN) ของการคัดกรองนี้ใน HOSxP — กรุณาส่งผลคัดกรองเข้า HOSxP ก่อน',
  REFEROUT_ALREADY_EXISTS: 'Visit (VN) นี้มีบันทึกใบส่งตัวในตาราง referout ของ HOSxP อยู่แล้ว',
  REFEROUT_ID_COLLISION_SERIAL_LAG: 'เลข referout_id ชนกับข้อมูลเดิม (กรุณาตรวจ serial referout_id)',
  REPLAY_PAYLOAD_CHANGED: 'ออก referout ใน Ledger แล้ว แต่ข้อมูลส่งต่อเปลี่ยนไป กรุณาตรวจสอบใน HOSxP',
  SOURCE_CHANGED: 'สถานะการอนุมัติบนเว็บถูกเปลี่ยนแปลงระหว่างทำงาน',
  IMPORT_BUSY: 'ระบบกำลังประมวลผลรายการนี้อยู่ กรุณารอสักครู่',
});

function writeEnabled(config, args = process.argv) {
  return (
    config?.HOSXP_IMPORT_ENABLED === 'true' &&
    args.includes('--write') &&
    args.includes('--confirm-referout-write')
  );
}

function parseDetails(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return {};
  }
}

function formatConflictMessage(code, detail) {
  const base = CONFLICT_LABELS_TH[code] || code;
  if (code === 'REFEROUT_ALREADY_EXISTS' && detail?.existingReferNumber) {
    return `${base} (เลขที่ส่งตัวเดิม: ${detail.existingReferNumber})`;
  }
  return base;
}

async function fetchLatestByTypePerson(source, action, { targetIds = null, limit = 2000 } = {}) {
  let q = source
    .from('activity_logs')
    .select('target_id,details,username,created_at,id')
    .eq('action', action)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit);
  if (Array.isArray(targetIds) && targetIds.length > 0) {
    q = q.in('target_id', targetIds);
  }
  const { data, error } = await q;
  if (error) throw new Error('SOURCE_READ_FAILED');
  const map = new Map();
  for (const row of data || []) {
    const pid = String(row?.target_id || '').trim();
    if (!pid) continue;
    const d = parseDetails(row.details);
    const type = String(d.type || '').toUpperCase();
    if (!['FIT', 'HEP'].includes(type)) continue;
    const key = `${type}:${pid}`;
    if (map.has(key)) continue;
    map.set(key, { ...d, type, loggedBy: row.username || '', loggedAt: row.created_at || '' });
  }
  return map;
}

async function fetchLatestByPerson(source, action, targetIds) {
  if (!targetIds.length) return new Map();
  const { data, error } = await source
    .from('activity_logs')
    .select('target_id,details,created_at,id')
    .eq('action', action)
    .in('target_id', targetIds)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(1000);
  if (error) throw new Error('SOURCE_READ_FAILED');
  const map = new Map();
  for (const row of data || []) {
    const pid = String(row?.target_id || '').trim();
    if (!pid || map.has(pid)) continue;
    map.set(pid, parseDetails(row.details));
  }
  return map;
}

async function fetchApprovedCandidates(source, { personId = null, type = null, limit = 5 } = {}) {
  const syncMap = await fetchLatestByTypePerson(source, 'SCREENING_REFERRAL_HOSXP_SYNC', {
    targetIds: personId ? [personId] : null,
  });

  const approved = [];
  for (const [key, state] of syncMap.entries()) {
    if (state.status !== 'approved') continue;
    const [itemType, pid] = key.split(':');
    if (personId && pid !== personId) continue;
    if (type && itemType !== String(type).toUpperCase()) continue;
    approved.push({ key, type: itemType, personId: pid, state });
  }
  if (approved.length === 0) return { candidates: [] };

  approved.sort((a, b) =>
    String(a.state.approvedAt || a.state.loggedAt || '').localeCompare(
      String(b.state.approvedAt || b.state.loggedAt || '')
    )
  );
  const sliced = approved.slice(0, limit);
  const pids = [...new Set(sliced.map((a) => a.personId))];

  const [
    { data: popRows, error: popErr },
    issuedMap,
    followupMap,
    hepSyncMap,
    hepDetailMap,
    fitPrepRes,
    linksMap,
  ] = await Promise.all([
    source
      .from('population')
      .select('person_id,cid,title,fname,lname,birth_date,moo,house,chronic,fobt_date,hep_date')
      .in('person_id', pids),
    fetchLatestByTypePerson(source, 'SCREENING_REFERRAL_ISSUED', { targetIds: pids }),
    fetchLatestByTypePerson(source, 'SCREENING_REFERRAL_FOLLOWUP', { targetIds: pids }),
    fetchLatestByPerson(source, 'HEP_HOSXP_SYNC', pids),
    fetchLatestByPerson(source, 'HEP_SCREENING_DETAIL', pids),
    source
      .from('hosxp_fit_preparations')
      .select('id,person_id,screen_date,prepared_at')
      .in('person_id', pids)
      .order('prepared_at', { ascending: false })
      .limit(500),
    fetchIdentityLinksMap(source, pids),
  ]);
  if (popErr) throw new Error('SOURCE_READ_FAILED');

  const popMap = new Map((popRows || []).map((p) => [p.person_id, p]));
  const fitPrepByPid = new Map();
  const prepIds = [];
  if (!fitPrepRes.error && Array.isArray(fitPrepRes.data)) {
    for (const pr of fitPrepRes.data) {
      if (!fitPrepByPid.has(pr.person_id)) {
        fitPrepByPid.set(pr.person_id, pr);
        if (pr.id) prepIds.push(pr.id);
      }
    }
  }

  const fitVnByPrepId = new Map();
  if (prepIds.length > 0) {
    const { data: impRows } = await source
      .from('hosxp_fit_import_results')
      .select('preparation_id,vn,import_status')
      .in('preparation_id', prepIds);
    for (const r of impRows || []) {
      if (r.import_status === 'imported' && r.vn) {
        fitVnByPrepId.set(r.preparation_id, String(r.vn));
      }
    }
  }

  const candidates = sliced.map((entry) => {
    const person = popMap.get(entry.personId) || { person_id: entry.personId };
    const issued = issuedMap.get(entry.key) || {};
    const followup = followupMap.get(entry.key) || {};
    let vn = '';
    let screenDate = '';
    let hbvPositive = false;
    let hcvPositive = false;

    if (entry.type === 'HEP') {
      const hepSync = hepSyncMap.get(entry.personId) || {};
      const hepDetail = hepDetailMap.get(entry.personId) || {};
      vn = String(hepSync.hosxpVn || '').trim();
      screenDate = String(hepDetail.screenDate || person.hep_date || issued.screenDate || '').trim();
      hbvPositive = hepDetail.hbvResult === 'positive' || issued.hbvPositive === true;
      hcvPositive = hepDetail.hcvResult === 'positive' || issued.hcvPositive === true;
    } else {
      const prep = fitPrepByPid.get(entry.personId);
      vn = prep ? fitVnByPrepId.get(prep.id) || '' : '';
      screenDate = String(prep?.screen_date || person.fobt_date || issued.screenDate || '').trim();
    }

    return {
      personId: entry.personId,
      type: entry.type,
      vn,
      person,
      linkedIdentity: linksMap.get(entry.personId) || null,
      referral: {
        screenDate,
        appointmentDate: String(followup.appointmentDate || issued.appointmentDate || '').trim(),
        previousDoctor: String(issued.previousDoctor || '').trim(),
        hbvPositive,
        hcvPositive,
      },
    };
  });

  return { candidates };
}

async function logSyncStatus(source, personId, details) {
  await source.from('activity_logs').insert([
    {
      username: 'lan-referout-sync',
      action: 'SCREENING_REFERRAL_HOSXP_SYNC',
      target_id: personId,
      details: JSON.stringify(details),
    },
  ]);
}

async function runImport(envCfg, args = process.argv.slice(2)) {
  const isWrite = writeEnabled(envCfg, args);
  const personArg = args.find((a) => a.startsWith('--person='))?.slice(9) || null;
  const typeArg = args.find((a) => a.startsWith('--type='))?.slice(7) || null;
  const limitArg = Number(args.find((a) => a.startsWith('--limit='))?.slice(8) || 5);
  const limit = Math.min(20, Math.max(1, Number.isFinite(limitArg) ? limitArg : 5));

  const supaUrl = envCfg.SUPABASE_URL || envCfg.NEXT_PUBLIC_SUPABASE_URL;
  const supaKey = envCfg.SUPABASE_SERVICE_ROLE_KEY;
  if (!isAllowedSourceUrl(supaUrl)) throw new Error('INVALID_SUPABASE_URL');
  requireServiceKey(supaKey);

  const source = createClient(supaUrl, supaKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const cfg = resolveConfig(envCfg);

  const db = await mysql.createConnection({
    host: envCfg.HOSXP_DB_HOST,
    port: Number(envCfg.HOSXP_DB_PORT || 3306),
    user: envCfg.HOSXP_DB_USER,
    password: envCfg.HOSXP_DB_PASSWORD,
    database: envCfg.HOSXP_DB_NAME,
    dateStrings: true,
    connectTimeout: 8000,
  });

  try {
    await db.query('SET NAMES utf8mb4');
    const preflight = await inspect(db, envCfg);
    if (!preflight.catalogVerified) {
      return { mode: 'blocked', reason: 'CATALOG_NOT_VERIFIED', issues: preflight.issues };
    }
    if (isWrite && !preflight.ledgerInstalled) {
      return { mode: 'blocked', reason: 'LEDGER_NOT_INSTALLED', issues: preflight.issues };
    }

    const { candidates } = await fetchApprovedCandidates(source, {
      personId: personArg,
      type: typeArg,
      limit,
    });

    let importedCount = 0;
    let conflictCount = 0;
    const results = [];

    for (const c of candidates) {
      const maskedCid = maskCid(c.person.cid);
      if (!isWrite) {
        const chk = await targetCheck(db, {
          type: c.type,
          person: c.person,
          vn: c.vn,
          screenDate: c.referral.screenDate,
          linkedIdentity: c.linkedIdentity || null,
          cfg,
        });
        results.push({
          personId: c.personId,
          type: c.type,
          maskedCid,
          status: chk.status,
          vn: chk.vn || c.vn || null,
          existingReferNumber: chk.existingReferNumber || null,
        });
        if (chk.status !== 'READY_TO_IMPORT') conflictCount += 1;
        continue;
      }

      try {
        const res = await writeReferout(db, {
          type: c.type,
          person: c.person,
          referral: c.referral,
          vn: c.vn,
          linkedIdentity: c.linkedIdentity || null,
          cfg,
          revalidate: async () => {
            const latestMap = await fetchLatestByTypePerson(source, 'SCREENING_REFERRAL_HOSXP_SYNC', {
              targetIds: [c.personId],
              limit: 20,
            });
            const latest = latestMap.get(`${c.type}:${c.personId}`);
            if (!latest || latest.status !== 'approved') {
              throw new Error('SOURCE_CHANGED');
            }
          },
        });

        await logSyncStatus(source, c.personId, {
          type: c.type,
          status: 'synced',
          referoutId: res.referoutId,
          referNumber: res.referNumber,
          vn: res.vn,
          replayed: Boolean(res.replayed),
          maskedCid,
          syncedAt: new Date().toISOString(),
        });

        importedCount += 1;
        results.push({
          personId: c.personId,
          type: c.type,
          maskedCid,
          status: 'synced',
          referoutId: res.referoutId,
          referNumber: res.referNumber,
          vn: res.vn,
          replayed: Boolean(res.replayed),
        });
      } catch (err) {
        conflictCount += 1;
        const code = String(err?.message || 'UNKNOWN_ERROR');
        const message = formatConflictMessage(code, err?.detail);
        try {
          await logSyncStatus(source, c.personId, {
            type: c.type,
            status: 'failed',
            code,
            error: message,
            existingReferNumber: err?.detail?.existingReferNumber || null,
            maskedCid,
            failedAt: new Date().toISOString(),
          });
        } catch {
          // best-effort status log
        }
        results.push({
          personId: c.personId,
          type: c.type,
          maskedCid,
          status: 'failed',
          code,
        });
      }
    }

    return {
      mode: isWrite ? 'write' : 'dry-run',
      ledgerInstalled: preflight.ledgerInstalled,
      checkedCount: candidates.length,
      importedCount,
      conflictCount,
      results,
    };
  } finally {
    await db.end();
  }
}

async function main() {
  const envCfg = {
    ...readEnvFile(path.resolve(__dirname, '../.env.sync')),
    ...(process.env.HOSXP_IMPORT_ENABLED
      ? { HOSXP_IMPORT_ENABLED: process.env.HOSXP_IMPORT_ENABLED }
      : {}),
  };
  const report = await runImport(envCfg, process.argv.slice(2));
  console.log(JSON.stringify(report, null, 2));
  if (report.mode === 'blocked') process.exitCode = 1;
}

if (require.main === module) {
  main().catch((err) => {
    console.error('REFEROUT_IMPORT_FAILED:', err?.message || 'UNKNOWN');
    process.exitCode = 1;
  });
}

module.exports = {
  CONFLICT_LABELS_TH,
  writeEnabled,
  formatConflictMessage,
  fetchApprovedCandidates,
  runImport,
};
