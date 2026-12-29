#!/usr/bin/env node
// Explicit Thai Traditional Medicine -> HOSxP LAN connector.
// Default mode is strictly --dry-run (read-only). Actual writes require HOSXP_IMPORT_ENABLED=true,
// --write, --confirm-thai-med-write, catalog verification, ledger installation, and staff approval.
const path = require('node:path');
const mysql = require('mysql2/promise');
const { createClient } = require('@supabase/supabase-js');
const { readEnvFile } = require('./remote-card-station.cjs');
const { requireServiceKey, isAllowedSourceUrl } = require('./lan-service-key.cjs');
const { resolveConfig } = require('./hosxp-thai-med-config.cjs');
const { inspect } = require('./hosxp-thai-med-preflight.cjs');
const { stamp, maskCid, normalizeServiceKind, targetCheck, writeThaiMedVisit } = require('./hosxp-thai-med-writer.cjs');
const { fetchIdentityLinksMap } = require('./hosxp-identity-link-helper.cjs');

const CONFLICT_LABELS_TH = Object.freeze({
  TEMP_PERSON_NOT_ALLOWED: 'ยังเป็นรหัสชั่วคราว P-... ต้องขึ้นทะเบียนและออก HN ใน HOSxP ก่อน',
  IDENTITY_LINK_CHANGED: 'ข้อมูลผูก HN ใน person_identity_links ไม่ตรงกับฐานข้อมูล HOSxP',
  INVALID_CID: 'เลขบัตรประชาชน 13 หลักไม่ถูกต้อง',
  INVALID_SCREEN_DATE: 'วันที่ให้บริการไม่ถูกต้องหรือเกินวันที่ปัจจุบัน',
  EMPTY_SERVICE_NOT_ALLOWED: 'ต้องมีอย่างน้อย 1 หัตถการ หรือ 1 รายการยาสมุนไพร',
  PERSON_NOT_FOUND: 'ไม่พบเลขบัตรประชาชนในตาราง person ของ HOSxP',
  DUPLICATE_PERSON_CID: 'พบเลขบัตรประชาชนซ้ำในตาราง person ของ HOSxP',
  PATIENT_NOT_FOUND: 'ไม่พบเลขบัตรประชาชนในตาราง patient ของ HOSxP (ยังไม่มี HN)',
  DUPLICATE_PATIENT_CID: 'พบเลขบัตรประชาชนซ้ำในตาราง patient ของ HOSxP',
  DECEASED_REQUIRES_REVIEW: 'สถานะใน HOSxP ระบุเสียชีวิต/จำหน่าย กรุณาตรวจสอบ',
  IDENTITY_REQUIRES_REVIEW: 'ชื่อ-นามสกุล หรือวันเกิดไม่ตรงกับฐานข้อมูล HOSxP',
  HN_LINK_CONFLICT: 'HN ในตาราง person และ patient ของ HOSxP ไม่ตรงกัน',
  PROVIDER_NOT_FOUND: 'ไม่พบรหัสผู้ให้บริการในตาราง health_med_provider ของ HOSxP',
  HERBAL_DRUG_NOT_FOUND: 'ไม่พบรหัสยาสมุนไพรในตาราง drugitems ของ HOSxP',
  VN_COLLISION_RETRY: 'เลข VN ชนกันในวินาทีเดียวกัน กรุณารอสักครู่แล้วรันใหม่',
  REPLAY_PAYLOAD_CHANGED: 'บันทึกเข้า Ledger แล้ว แต่ข้อมูลบนเว็บถูกแก้ไขภายหลัง กรุณาตรวจสอบใน HOSxP',
  SPLIT_KIND_LEDGER_MIGRATION_REQUIRED: 'ยังไม่ได้รันคำสั่ง SQL แยกประเภทบริการ (service_kind) ในตาราง survey_thai_med_import_ledger ของ HOSxP จึงยังไม่สามารถออก 2 VN/วันได้',
  SOURCE_CHANGED: 'สถานะคิวบนเว็บถูกเปลี่ยนระหว่างรัน กรุณาตรวจสอบอีกครั้ง',
  IMPORT_BUSY: 'ระบบกำลังประมวลผลรายการนี้อยู่ กรุณารอสักครู่',
});

function writeEnabled(config, args = process.argv) {
  return (
    config?.HOSXP_IMPORT_ENABLED === 'true' &&
    args.includes('--write') &&
    args.includes('--confirm-thai-med-write')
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

async function fetchApprovedCandidates(source, { personId = null, limit = 5 } = {}) {
  let sq = source
    .from('activity_logs')
    .select('target_id,details,username,created_at,id')
    .eq('action', 'THAI_MED_HOSXP_SYNC')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(2000);
  if (personId) sq = sq.eq('target_id', personId);
  const { data: syncRows, error: sErr } = await sq;
  if (sErr) throw new Error('SOURCE_READ_FAILED');

  const latestSyncByKey = new Map();
  for (const row of syncRows || []) {
    const pid = String(row?.target_id || '').trim();
    if (!pid) continue;
    const d = parseDetails(row.details);
    const sd = String(d.screenDate || '').trim();
    if (!sd) continue;
    const kind = normalizeServiceKind(d);
    const key = `${pid}:${sd}:${kind}`;
    if (latestSyncByKey.has(key)) continue;
    latestSyncByKey.set(key, { ...d, serviceKind: kind, loggedBy: row.username || '', loggedAt: row.created_at || '' });
  }

  const approvedEntries = [];
  for (const [key, state] of latestSyncByKey.entries()) {
    if (state.status !== 'approved') continue;
    const parts = key.split(':');
    const kind = parts.pop();
    const sd = parts.pop();
    const pid = parts.join(':');
    if (personId && pid !== personId) continue;
    approvedEntries.push({ key, personId: pid, screenDate: sd, serviceKind: kind, state });
  }
  if (approvedEntries.length === 0) return { candidates: [] };

  approvedEntries.sort((a, b) =>
    String(a.state.approvedAt || a.state.loggedAt || '').localeCompare(
      String(b.state.approvedAt || b.state.loggedAt || '')
    )
  );
  const sliced = approvedEntries.slice(0, limit);
  const pids = [...new Set(sliced.map((e) => e.personId))];

  const [{ data: popRows, error: pErr }, { data: svcRows, error: svcErr }, linksMap] = await Promise.all([
    source
      .from('population')
      .select('person_id,cid,title,fname,lname,birth_date')
      .in('person_id', pids),
    source
      .from('activity_logs')
      .select('target_id,details,created_at,id')
      .eq('action', 'THAI_MED_SERVICE')
      .in('target_id', pids)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(1000),
    fetchIdentityLinksMap(source, pids),
  ]);
  if (pErr || svcErr) throw new Error('SOURCE_READ_FAILED');

  const popMap = new Map((popRows || []).map((p) => [p.person_id, p]));
  const latestSvcByKey = new Map();
  for (const row of svcRows || []) {
    const pid = String(row?.target_id || '').trim();
    const d = parseDetails(row.details);
    const sd = String(d.screenDate || '').trim();
    if (!pid || !sd) continue;
    const kind = normalizeServiceKind(d);
    const k = `${pid}:${sd}:${kind}`;
    if (!latestSvcByKey.has(k)) latestSvcByKey.set(k, { ...d, serviceKind: kind });
  }

  const candidates = sliced
    .map((entry) => ({
      personId: entry.personId,
      screenDate: entry.screenDate,
      serviceKind: entry.serviceKind,
      person: popMap.get(entry.personId) || { person_id: entry.personId },
      linkedIdentity: linksMap.get(entry.personId) || null,
      record: latestSvcByKey.get(entry.key) || null,
    }))
    .filter((c) => Boolean(c.record));

  return { candidates };
}

async function logSyncStatus(source, personId, details) {
  await source.from('activity_logs').insert([
    {
      username: 'lan-thai-med-sync',
      action: 'THAI_MED_HOSXP_SYNC',
      target_id: personId,
      details: JSON.stringify(details),
    },
  ]);
}

async function runImport(envCfg, args = process.argv.slice(2)) {
  const isWrite = writeEnabled(envCfg, args);
  const personArg = args.find((a) => a.startsWith('--person='))?.slice(9) || null;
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
      limit,
    });

    const today = stamp().date;
    let importedCount = 0;
    let conflictCount = 0;
    const results = [];

    for (const c of candidates) {
      const maskedCid = maskCid(c.person.cid);
      if (!isWrite) {
        const chk = await targetCheck(db, {
          person: c.person,
          record: c.record,
          today,
          linkedIdentity: c.linkedIdentity || null,
          cfg,
        });
        results.push({
          personId: c.personId,
          screenDate: c.screenDate,
          maskedCid,
          status: chk.status,
        });
        if (chk.status !== 'READY_TO_IMPORT') conflictCount += 1;
        continue;
      }

      try {
        const res = await writeThaiMedVisit(db, {
          person: c.person,
          record: c.record,
          linkedIdentity: c.linkedIdentity || null,
          cfg,
          revalidate: async () => {
            const { data: latestRows } = await source
              .from('activity_logs')
              .select('details')
              .eq('action', 'THAI_MED_HOSXP_SYNC')
              .eq('target_id', c.personId)
              .order('created_at', { ascending: false })
              .order('id', { ascending: false })
              .limit(20);
            const match = (latestRows || [])
              .map((r) => parseDetails(r.details))
              .find(
                (d) =>
                  String(d.screenDate || '') === c.screenDate &&
                  normalizeServiceKind(d) === c.serviceKind
              );
            if (!match || match.status !== 'approved') {
              throw new Error('SOURCE_CHANGED');
            }
          },
        });

        await logSyncStatus(source, c.personId, {
          status: 'synced',
          screenDate: c.screenDate,
          serviceKind: c.serviceKind,
          hosxpVn: res.hosxpVn,
          healthMedServiceId: res.healthMedServiceId,
          healthMedQueueId: res.healthMedQueueId,
          operationCount: res.operationCount,
          drugCount: res.drugCount,
          totalPrice: res.totalPrice,
          replayed: Boolean(res.replayed),
          maskedCid,
          syncedAt: new Date().toISOString(),
        });

        importedCount += 1;
        results.push({
          personId: c.personId,
          screenDate: c.screenDate,
          serviceKind: c.serviceKind,
          maskedCid,
          status: 'synced',
          hosxpVn: res.hosxpVn,
          totalPrice: res.totalPrice,
          replayed: Boolean(res.replayed),
        });
      } catch (err) {
        conflictCount += 1;
        const code = String(err?.message || 'UNKNOWN_ERROR');
        const message = CONFLICT_LABELS_TH[code] || code;
        try {
          await logSyncStatus(source, c.personId, {
            status: 'failed',
            screenDate: c.screenDate,
            serviceKind: c.serviceKind,
            code,
            error: message,
            maskedCid,
            failedAt: new Date().toISOString(),
          });
        } catch {
          // best-effort status log
        }
        results.push({
          personId: c.personId,
          screenDate: c.screenDate,
          serviceKind: c.serviceKind,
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
    console.error('THAI_MED_IMPORT_FAILED:', err?.message || 'UNKNOWN');
    process.exitCode = 1;
  });
}

module.exports = {
  CONFLICT_LABELS_TH,
  writeEnabled,
  fetchApprovedCandidates,
  runImport,
};
