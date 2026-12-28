#!/usr/bin/env node
// Explicit Dental Screening -> HOSxP LAN connector.
// Default mode is strictly --dry-run (read-only). Actual writes require HOSXP_IMPORT_ENABLED=true,
// --write, --confirm-dental-write, catalog verification, ledger installation, and staff approval.
const path = require('node:path');
const mysql = require('mysql2/promise');
const { createClient } = require('@supabase/supabase-js');
const { readEnvFile } = require('./remote-card-station.cjs');
const { requireServiceKey, isAllowedSourceUrl } = require('./lan-service-key.cjs');
const { resolveConfig } = require('./hosxp-dental-config.cjs');
const { inspect } = require('./hosxp-dental-preflight.cjs');
const { stamp, targetCheck, writeDentalVisit } = require('./hosxp-dental-writer.cjs');
const { fetchIdentityLinksMap } = require('./hosxp-identity-link-helper.cjs');

const CONFLICT_LABELS_TH = Object.freeze({
  TEMP_PERSON_NOT_ALLOWED: 'ยังเป็นรหัสชั่วคราว P-... ต้องขึ้นทะเบียนและรวมรหัสใน HOSxP ก่อน',
  IDENTITY_LINK_CHANGED: 'ข้อมูลผูก HN ใน person_identity_links ไม่ตรงกับฐานข้อมูล HOSxP',
  INVALID_CID: 'เลขบัตรประชาชน 13 หลักไม่ถูกต้องตามหลักเกณฑ์',
  INVALID_SCREEN_DATE: 'วันที่ตรวจฟันไม่ถูกต้องหรือเกินวันที่ปัจจุบัน',
  PERSON_NOT_FOUND: 'ไม่พบเลขบัตรประชาชนในตาราง person ของ HOSxP',
  DUPLICATE_PERSON_CID: 'พบเลขบัตรประชาชนซ้ำในตาราง person ของ HOSxP',
  PATIENT_NOT_FOUND: 'ไม่พบเลขบัตรประชาชนในตาราง patient ของ HOSxP (ยังไม่มี HN)',
  DUPLICATE_PATIENT_CID: 'พบเลขบัตรประชาชนซ้ำในตาราง patient ของ HOSxP',
  DECEASED_REQUIRES_REVIEW: 'สถานะใน HOSxP ระบุเสียชีวิต/จำหน่าย กรุณาตรวจสอบ',
  IDENTITY_REQUIRES_REVIEW: 'ชื่อ-นามสกุล หรือวันเกิด ไม่ตรงกับฐานข้อมูล HOSxP',
  HN_LINK_CONFLICT: 'HN ในตาราง person และ patient ของ HOSxP ไม่ตรงกัน',
  INVALID_BIRTH_DATE: 'วันเกิดไม่สอดคล้องกับวันที่ตรวจฟัน',
  VN_COLLISION_RETRY: 'เลข VN ชนกันในวินาทีเดียวกัน กรุณารันใหม่อีกครั้ง',
  REPLAY_PAYLOAD_CHANGED: 'มี Visit เดิมอยู่ใน HOSxP แล้ว และผลตรวจบนเว็บถูกแก้ไขหลังส่ง (หากต้องการส่งใหม่ ให้ลบ Visit เดิมใน HOSxP ก่อน หรือแก้ตรงใน HOSxP)',
  HN_ALREADY_IMPORTED_THIS_DATE: 'มีบันทึกตรวจฟันใน Ledger ของ HN นี้ในวันเดียวกันแล้ว',
  DTTM_NOT_FOUND: 'ไม่พบรหัสหัตถการ dttm ใน HOSxP',
  PP_MAPPING_CHANGED: 'ไม่พบรหัส PP Special ในตาราง pp_special_type ของ HOSxP',
});

function writeEnabled(config, args = process.argv) {
  return (
    config?.HOSXP_IMPORT_ENABLED === 'true' &&
    args.includes('--write') &&
    args.includes('--confirm-dental-write')
  );
}

async function fetchApprovedCandidates(source, { personId = null, limit = 5 } = {}) {
  let q = source
    .from('dental_screenings')
    .select('*')
    .eq('hosxp_sync_status', 'approved')
    .order('approved_at', { ascending: true })
    .limit(personId ? 20 : limit);
  if (personId) q = q.eq('person_id', personId);

  const { data: records, error } = await q;
  if (error) {
    if (['PGRST205', '42P01'].includes(error.code)) {
      return { candidates: [], tableMissing: true };
    }
    throw new Error('SOURCE_READ_FAILED');
  }
  if (!records || records.length === 0) return { candidates: [], tableMissing: false };

  const pids = [...new Set(records.map((r) => r.person_id).filter(Boolean))];
  const [{ data: popRows, error: pErr }, linksMap] = await Promise.all([
    source
      .from('population')
      .select('person_id,cid,title,fname,lname,birth_date')
      .in('person_id', pids),
    fetchIdentityLinksMap(source, pids),
  ]);
  if (pErr) throw new Error('SOURCE_READ_FAILED');

  const popMap = new Map((popRows || []).map((p) => [p.person_id, p]));
  const candidates = records.map((record) => ({
    id: record.id,
    personId: record.person_id,
    screenDate: record.screen_date,
    record,
    person: popMap.get(record.person_id) || { person_id: record.person_id },
    linkedIdentity: linksMap.get(record.person_id) || null,
  }));

  return { candidates, tableMissing: false };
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

    const { candidates, tableMissing } = await fetchApprovedCandidates(source, {
      personId: personArg,
      limit,
    });
    if (tableMissing) {
      return { mode: isWrite ? 'write' : 'dry-run', tableMissing: true, checkedCount: 0, importedCount: 0, conflictCount: 0, results: [] };
    }

    const today = stamp().date;
    let importedCount = 0;
    let conflictCount = 0;
    const results = [];

    for (const c of candidates) {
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
          status: chk.status,
          visitMode: chk.visitMode || null,
        });
        if (chk.status !== 'READY_TO_IMPORT') conflictCount += 1;
        continue;
      }

      try {
        const res = await writeDentalVisit(db, {
          person: c.person,
          record: c.record,
          linkedIdentity: c.linkedIdentity || null,
          cfg,
          revalidate: async () => {
            const { data: cur } = await source
              .from('dental_screenings')
              .select('hosxp_sync_status,updated_at')
              .eq('id', c.id)
              .single();
            if (!cur || cur.hosxp_sync_status !== 'approved') {
              throw new Error('SOURCE_CHANGED');
            }
          },
        });
        await source
          .from('dental_screenings')
          .update({
            hosxp_sync_status: 'synced',
            hosxp_vn: res.hosxpVn,
            hosxp_synced_at: new Date().toISOString(),
            hosxp_error: null,
          })
          .eq('id', c.id);
        importedCount += 1;
        results.push({ personId: c.personId, screenDate: c.screenDate, ...res });
      } catch (err) {
        conflictCount += 1;
        const code = String(err?.message || 'UNKNOWN_ERROR');
        const label = CONFLICT_LABELS_TH[code] || code;
        await source
          .from('dental_screenings')
          .update({
            hosxp_sync_status: 'failed',
            hosxp_error: label,
          })
          .eq('id', c.id);
        results.push({ personId: c.personId, screenDate: c.screenDate, status: 'failed', code });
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
    ...(process.env.HOSXP_IMPORT_ENABLED ? { HOSXP_IMPORT_ENABLED: process.env.HOSXP_IMPORT_ENABLED } : {}),
  };
  const report = await runImport(envCfg, process.argv.slice(2));
  console.log(JSON.stringify(report, null, 2));
  if (report.mode === 'blocked') process.exitCode = 1;
}

if (require.main === module) {
  main().catch((err) => {
    console.error('DENTAL_IMPORT_FAILED:', err?.message || 'UNKNOWN');
    process.exitCode = 1;
  });
}

module.exports = {
  CONFLICT_LABELS_TH,
  writeEnabled,
  fetchApprovedCandidates,
  runImport,
};
