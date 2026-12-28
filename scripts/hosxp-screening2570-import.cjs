// Explicit Screening 2570 -> HOSxP LAN connector.
// Default mode is strictly --dry-run (read-only). Actual writes require HOSXP_IMPORT_ENABLED=true,
// --write, --confirm-screening2570-write, catalog verification, ledger table installation,
// and explicit staff approval ("approved_for_lan") in the web queue.
const path = require('node:path');
const mysql = require('mysql2/promise');
const { createClient } = require('@supabase/supabase-js');
const { readConfig } = require('./refresh-hosxp-review.cjs');
const { requireServiceKey, isAllowedSourceUrl } = require('./lan-service-key.cjs');
const cfg = require('./hosxp-screening2570-config.cjs');
const { inspect } = require('./hosxp-screening2570-preflight.cjs');
const {
  stamp,
  extractOpdscreenVitals,
  targetCheck,
  writeScreening2570,
} = require('./hosxp-screening2570-writer.cjs');
const { buildDmhtPayload } = require('./hosxp-screening2570-dmht.cjs');
const { fetchIdentityLinksMap } = require('./hosxp-identity-link-helper.cjs');

const CONFLICT_LABELS_TH = Object.freeze({
  SOURCE_EDITED_AFTER_APPROVAL:
    'ข้อมูลคัดกรองถูกแก้ไขหลังอนุมัติส่ง LAN กรุณาตรวจสอบและอนุมัติใหม่',
  SCREENING_RECORD_NOT_FOUND: 'ไม่พบข้อมูลผลคัดกรอง 2570 ในฐานข้อมูล',
  TEMP_PERSON_NOT_ALLOWED:
    'ยังเป็นรหัสชั่วคราว P-... ต้องขึ้นทะเบียนและรวมรหัสใน HOSxP ก่อน',
  IDENTITY_LINK_CHANGED:
    'ข้อมูลผูก HN ใน person_identity_links ไม่ตรงกับฐานข้อมูล HOSxP',
  INVALID_CID: 'เลขบัตรประชาชน 13 หลักไม่ถูกต้องตามหลักเกณฑ์',
  DUPLICATE_SOURCE_CID: 'พบเลขบัตรประชาชนซ้ำในฐานข้อมูลสำรวจ',
  SNAPSHOT_DUPLICATE_CID: 'พบเลขบัตรประชาชนซ้ำใน Snapshot HOSxP',
  INVALID_SCREEN_DATE:
    'วันที่คัดกรองไม่อยู่ในช่วงปีงบประมาณ 2570 หรือเกินวันที่ปัจจุบัน',
  NO_PP_SPECIAL_CODES: 'ไม่มีรหัส PP Special (1B...) สำหรับนำเข้า',
  OUTLIER_VALUES_REQUIRE_REVIEW:
    'พบค่าวัด (BP/น้ำหนัก/ส่วนสูง/เอว/ชีพจร/DTX) ผิดปกติ ต้องตรวจสอบก่อน',
  PERSON_NOT_FOUND: 'ไม่พบเลขบัตรประชาชนในตาราง person ของ HOSxP',
  DUPLICATE_PERSON_CID: 'พบเลขบัตรประชาชนซ้ำในตาราง person ของ HOSxP',
  PATIENT_NOT_FOUND:
    'ไม่พบเลขบัตรประชาชนในตาราง patient ของ HOSxP (ยังไม่มี HN)',
  DUPLICATE_PATIENT_CID: 'พบเลขบัตรประชาชนซ้ำในตาราง patient ของ HOSxP',
  DECEASED_REQUIRES_REVIEW:
    'สถานะใน HOSxP ระบุเสียชีวิต/จำหน่าย กรุณาตรวจสอบ',
  TARGET_CHANGED_SINCE_SYNC:
    'รหัส person_id ใน HOSxP เปลี่ยนแปลงจาก Snapshot ล่าสุด',
  IDENTITY_REQUIRES_REVIEW:
    'ชื่อ-นามสกุล หรือวันเกิด ไม่ตรงกับฐานข้อมูล HOSxP',
  HN_LINK_CONFLICT: 'HN ในตาราง person และ patient ของ HOSxP ไม่ตรงกัน',
  EXISTING_PP_REQUIRES_REVIEW:
    'พบรหัส 1B ซ้ำในปีงบประมาณ 2570 ใน HOSxP แล้ว (โหมดเข้มงวด)',
  ALL_PP_CODES_ALREADY_EXIST:
    'รหัส PP Special (1B...) ทั้งหมดมีบันทึกใน HOSxP ปีงบ 2570 แล้ว',
  EXISTING_DEP_VISIT_REQUIRES_REVIEW:
    'พบ Visit แผนกส่งเสริมฯ (048) ในวันเดียวกันใน HOSxP แล้ว',
  MULTIPLE_SAME_DAY_VISITS_REVIEW:
    'พบหลาย Visit ในวันเดียวกันใน HOSxP กรุณาตรวจสอบ',
  HN_ALREADY_IMPORTED_THIS_FY:
    'HN นี้ถูกนำเข้าผลคัดกรอง 2570 ไปแล้วในปีงบประมาณนี้',
  INVALID_BIRTH_DATE: 'วันเกิดไม่สอดคล้องกับวันที่คัดกรอง',
  VN_COLLISION_RETRY: 'เลข VN ชนกันในวินาทีเดียวกัน กรุณารันใหม่อีกครั้ง',
  REPLAY_PAYLOAD_CHANGED:
    'ข้อมูลคัดกรองเปลี่ยนไปจากรอบที่เคยนำเข้าลง Ledger แล้ว',
  SOURCE_CHANGED: 'ข้อมูลต้นทางมีการเปลี่ยนแปลงระหว่างการนำเข้า',
});

const CONFLICT_CODES = new Set(Object.keys(CONFLICT_LABELS_TH));

function writeEnabled(config, args = process.argv) {
  return (
    config?.HOSXP_IMPORT_ENABLED === 'true' &&
    args.includes('--write') &&
    args.includes('--confirm-screening2570-write')
  );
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

async function readSupabase(query) {
  const { data, error } = await query;
  if (error) throw new Error('SOURCE_READ_FAILED');
  return data;
}

async function readOptionalTable(query) {
  const { data, error } = await query;
  if (error) {
    if (['PGRST205', '42P01'].includes(error.code)) return [];
    throw new Error('SOURCE_READ_FAILED');
  }
  return data || [];
}

function computeAgeYears(birthDate, screenDate) {
  const b = String(birthDate || '').slice(0, 10);
  const s = String(screenDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b)) return 40;
  const ref = /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : new Date().toISOString().slice(0, 10);
  const by = Number(b.slice(0, 4));
  const ry = Number(ref.slice(0, 4));
  let age = ry - by;
  if (ref.slice(5, 10) < b.slice(5, 10)) age -= 1;
  return Math.max(0, age);
}

async function fetchApprovedCandidates(source, { personId = null, limit = 5 } = {}) {
  let logQuery = source
    .from('activity_logs')
    .select('id,target_id,details,username,created_at')
    .eq('action', 'SCREENING_2570_HOSXP_SYNC')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(personId ? 50 : 1000);
  if (personId) logQuery = logQuery.eq('target_id', personId);

  const syncLogs = await readSupabase(logQuery);
  const latestByPid = new Map();
  for (const row of syncLogs || []) {
    const pid = String(row.target_id || '').trim();
    if (!pid || latestByPid.has(pid)) continue;
    const parsed = parseJsonSafe(row.details);
    if (parsed?.fiscalYear && Number(parsed.fiscalYear) !== cfg.fiscalYear) continue;
    latestByPid.set(pid, {
      status: parsed?.status || 'pending',
      approvedAt: parsed?.approvedAt || parsed?.syncedAt || row.created_at || null,
      approvedBy: parsed?.approvedBy || row.username || '',
      raw: row,
    });
  }

  let approvedEntries = [...latestByPid.entries()].filter(
    ([, state]) => state.status === 'approved_for_lan'
  );
  if (personId && approvedEntries.length === 0) {
    return {
      candidates: [],
      notApprovedStatus: latestByPid.get(personId)?.status || 'not_approved',
    };
  }
  if (!personId) {
    approvedEntries = approvedEntries.slice(0, limit);
  }
  if (approvedEntries.length === 0) {
    return { candidates: [], notApprovedStatus: null };
  }

  const targetIds = approvedEntries.map(([pid]) => pid);
  const [tableRows, fallbackLogs, popRows, linksMap] = await Promise.all([
    readOptionalTable(
      source
        .from('annual_health_screenings_2570')
        .select(
          'person_id,fiscal_year,screen_date,form_data,pp_special_codes,bmi,updated_at'
        )
        .eq('fiscal_year', cfg.fiscalYear)
        .in('person_id', targetIds)
    ),
    readSupabase(
      source
        .from('activity_logs')
        .select('id,target_id,details,created_at')
        .eq('action', 'SCREENING_2570')
        .in('target_id', targetIds)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
    ).catch(() => []),
    readSupabase(
      source
        .from('population')
        .select('person_id,cid,title,fname,lname,birth_date')
        .in('person_id', targetIds)
    ),
    fetchIdentityLinksMap(source, targetIds),
  ]);

  const recordMap = new Map();
  for (const r of tableRows || []) {
    const pid = String(r.person_id || '').trim();
    if (pid) recordMap.set(pid, r);
  }
  for (const log of fallbackLogs || []) {
    const pid = String(log.target_id || '').trim();
    if (!pid || recordMap.has(pid)) continue;
    const parsed = parseJsonSafe(log.details);
    if (!parsed || !parsed.formData) continue;
    if (parsed.fiscalYear && Number(parsed.fiscalYear) !== cfg.fiscalYear) continue;
    recordMap.set(pid, {
      person_id: pid,
      fiscal_year: parsed.fiscalYear || cfg.fiscalYear,
      screen_date: parsed.screenDate || String(log.created_at || '').slice(0, 10),
      form_data: parsed.formData,
      pp_special_codes: Array.isArray(parsed.ppSpecialCodes) ? parsed.ppSpecialCodes : [],
      bmi: parsed.bmi ?? null,
      updated_at: parsed.updatedAt || log.created_at || null,
    });
  }

  const popMap = new Map();
  for (const p of popRows || []) {
    const pid = String(p.person_id || '').trim();
    if (pid) popMap.set(pid, p);
  }

  const cids = [...new Set([...popMap.values()].map((p) => String(p.cid || '').trim()).filter(Boolean))];
  const dupCidRows = cids.length
    ? await readSupabase(source.from('population').select('person_id,cid').in('cid', cids))
    : [];
  const cidCountMap = new Map();
  for (const r of dupCidRows || []) {
    const c = String(r.cid || '').trim();
    if (c) cidCountMap.set(c, (cidCountMap.get(c) || 0) + 1);
  }

  let latestBatch = null;
  let snapshotRows = [];
  if (cids.length) {
    const batches = await source
      .from('hosxp_review_batches')
      .select('id,captured_at,completed_at')
      .not('completed_at', 'is', null)
      .order('captured_at', { ascending: false })
      .limit(1);
    if (!batches.error && batches.data?.[0]) {
      latestBatch = batches.data[0];
      const snap = await source
        .from('hosxp_review_snapshot')
        .select('cid,hosxp_person_id')
        .eq('batch_id', latestBatch.id)
        .in('cid', cids);
      if (!snap.error && Array.isArray(snap.data)) {
        snapshotRows = snap.data;
      }
    }
  }

  const candidates = approvedEntries.map(([pid, approval]) => {
    const record = recordMap.get(pid) || null;
    const person = popMap.get(pid) || { person_id: pid };
    const cid = String(person.cid || '').trim();
    const dupCount = cid ? cidCountMap.get(cid) || 0 : 0;

    let snapshot = null;
    let snapshotDuplicate = false;
    if (latestBatch && cid) {
      const snaps = snapshotRows.filter((s) => String(s.cid || '').trim() === cid);
      if (snaps.length === 1) snapshot = snaps[0];
      else if (snaps.length > 1) snapshotDuplicate = true;
    }

    const screenDate = String(
      record?.screen_date || record?.form_data?.screenDate || ''
    ).trim();
    const rawCodes = Array.isArray(record?.pp_special_codes) ? record.pp_special_codes : [];
    const { hosxpCodes, mappedNotes } = cfg.normalizePpCodesForHosxp(rawCodes);
    const { vitals, outlierIssues } = extractOpdscreenVitals(
      record?.form_data || {},
      record?.bmi ?? null,
      {
        age: computeAgeYears(person.birth_date, screenDate),
        writeFbs: cfg.mapping.writeFbs,
      }
    );

    const recMs = Date.parse(record?.updated_at || '');
    const approvedMs = Date.parse(approval.approvedAt || '');
    const sourceEditedAfterApproval =
      Number.isFinite(recMs) && Number.isFinite(approvedMs) && recMs > approvedMs + 2000;

    let preConflict = null;
    if (!record) preConflict = 'SCREENING_RECORD_NOT_FOUND';
    else if (sourceEditedAfterApproval) preConflict = 'SOURCE_EDITED_AFTER_APPROVAL';
    else if (dupCount > 1) preConflict = 'DUPLICATE_SOURCE_CID';
    else if (snapshotDuplicate) preConflict = 'SNAPSHOT_DUPLICATE_CID';

    return {
      personId: pid,
      approval,
      record,
      person,
      linkedIdentity: linksMap.get(pid) || null,
      snapshot,
      screenDate,
      hosxpPpCodes: hosxpCodes,
      codeMappingNotes: mappedNotes,
      vitals,
      outlierIssues,
      preConflict,
    };
  });

  return { candidates, notApprovedStatus: null };
}

async function acknowledgeOutcome(source, outcome) {
  const pid = String(outcome?.personId || '').trim();
  if (!pid) throw new Error('PERSON_ID_REQUIRED');

  const nowIso = new Date().toISOString();
  let details;
  if (outcome.status === 'synced') {
    details = {
      fiscalYear: cfg.fiscalYear,
      status: 'synced',
      source: 'lan_auto',
      syncedAt: outcome.syncedAt || nowIso,
      syncedBy: outcome.syncedBy || 'LAN Auto-Import',
      hosxpVn: outcome.hosxpVn || '',
      visitMode: outcome.visitMode || 'new_visit',
      writtenCodes: Array.isArray(outcome.writtenCodes) ? outcome.writtenCodes : [],
      skippedCodes: Array.isArray(outcome.skippedCodes) ? outcome.skippedCodes : [],
      dmhtStatus: outcome.dmhtStatus || '',
      dmhtHeadId: outcome.dmhtHeadId ?? null,
      importedAt: outcome.importedAt || '',
      note: outcome.note || '',
    };
  } else {
    const code = outcome.errorCode || 'LAN_CONFLICT';
    details = {
      fiscalYear: cfg.fiscalYear,
      status: 'lan_conflict',
      source: 'lan_auto',
      conflictAt: outcome.conflictAt || nowIso,
      syncedAt: outcome.conflictAt || nowIso,
      syncedBy: outcome.syncedBy || 'LAN Auto-Import',
      errorCode: code,
      errorMessage: outcome.errorMessage || CONFLICT_LABELS_TH[code] || code,
      hosxpVn: '',
      note: outcome.note || '',
    };
  }

  const { error } = await source.from('activity_logs').insert([
    {
      user_id: null,
      username: 'lan-hosxp-2570',
      action: 'SCREENING_2570_HOSXP_SYNC',
      target_id: pid,
      details: JSON.stringify(details),
    },
  ]);
  if (error) throw new Error('COMMITTED_ACK_PENDING');
  return { ok: true, personId: pid, status: details.status };
}

async function runImport(config, args = process.argv, deps = {}) {
  requireServiceKey(config?.SUPABASE_SERVICE_ROLE_KEY);
  if (!config?.SUPABASE_URL || !isAllowedSourceUrl(config.SUPABASE_URL)) {
    throw new Error('HTTPS_SOURCE_REQUIRED');
  }

  const personArg = args.find((x) => x.startsWith('--person='));
  const personId = personArg ? personArg.slice(9).trim() : null;
  const allApproved = args.includes('--all-approved');

  if ((personArg && !personId) || (!personId && !allApproved)) {
    throw new Error('TARGET_SELECTION_REQUIRED');
  }
  if (personId && allApproved) {
    throw new Error('AMBIGUOUS_TARGET_SELECTION');
  }

  const limitArg = args.find((x) => x.startsWith('--limit='));
  const rawLimit = limitArg ? Number(limitArg.slice(8)) : 5;
  const limit = Number.isFinite(rawLimit) ? Math.min(20, Math.max(1, Math.trunc(rawLimit))) : 5;

  if (args.includes('--write') && !writeEnabled(config, args)) {
    throw new Error('WRITE_NOT_ENABLED');
  }
  const isWrite = writeEnabled(config, args);

  const inspectCatalog = deps.inspectCatalog || inspect;
  const preflight = await inspectCatalog(config);
  if (!preflight.catalogVerified) {
    throw new Error('CATALOG_CHANGED');
  }
  if (isWrite && !preflight.ledgerInstalled) {
    return {
      mode: 'blocked',
      reason: 'LEDGER_TABLE_NOT_INSTALLED',
      write_enabled: false,
      preflight: {
        catalogVerified: preflight.catalogVerified,
        ledgerInstalled: preflight.ledgerInstalled,
        mappingVersion: preflight.mappingVersion,
      },
    };
  }

  const source =
    deps.source ||
    createClient(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

  const ownsDb = !deps.db;
  const db =
    deps.db ||
    (await mysql.createConnection({
      host: config.HOSXP_DB_HOST,
      port: Number(config.HOSXP_DB_PORT || 3306),
      user: config.HOSXP_DB_USER,
      password: config.HOSXP_DB_PASSWORD || '',
      database: config.HOSXP_DB_NAME,
      dateStrings: true,
      connectTimeout: 8000,
    }));

  try {
    await db.query('SET NAMES utf8mb4');
    const { candidates, notApprovedStatus } = await fetchApprovedCandidates(source, {
      personId,
      limit,
    });

    const report = {
      mode: isWrite ? 'write' : 'dry_run',
      fiscalYear: cfg.fiscalYear,
      mappingVersion: cfg.mappingVersion,
      ledgerInstalled: preflight.ledgerInstalled,
      checkedCount: candidates.length,
      importedCount: 0,
      conflictCount: 0,
      results: [],
    };

    if (personId && candidates.length === 0) {
      report.results.push({
        personId,
        status: 'NOT_APPROVED_FOR_LAN',
        currentStatus: notApprovedStatus,
      });
      return report;
    }

    const today = stamp().date;

    for (const c of candidates) {
      if (c.preConflict) {
        if (isWrite) {
          await acknowledgeOutcome(source, {
            personId: c.personId,
            status: 'lan_conflict',
            errorCode: c.preConflict,
            errorMessage: CONFLICT_LABELS_TH[c.preConflict] || c.preConflict,
          });
        }
        report.conflictCount += 1;
        report.results.push({
          personId: c.personId,
          screenDate: c.screenDate,
          status: 'lan_conflict',
          errorCode: c.preConflict,
        });
        continue;
      }

      if (!isWrite) {
        let ledgerRow = null;
        if (preflight.ledgerInstalled) {
          const [rows] = await db.execute(
            'SELECT job_key,vn,visit_mode,written_codes,skipped_codes FROM survey_screening2570_ledger WHERE job_key=?',
            [`${cfg.fiscalYear}:${c.personId}`]
          );
          ledgerRow = rows[0] || null;
        }
        if (ledgerRow) {
          report.results.push({
            personId: c.personId,
            screenDate: c.screenDate,
            status: 'ALREADY_IN_LEDGER',
            hosxpVn: ledgerRow.vn,
            visitMode: ledgerRow.visit_mode,
          });
          continue;
        }

        await db.query('START TRANSACTION READ ONLY');
        let check;
        try {
          check = await targetCheck(db, {
            person: c.person,
            screenDate: c.screenDate,
            hosxpPpCodes: c.hosxpPpCodes,
            outlierIssues: c.outlierIssues,
            snapshot: c.snapshot,
            linkedIdentity: c.linkedIdentity || null,
            today,
            cfg,
          });
        } finally {
          await db.rollback().catch(() => {});
        }

        if (check.status !== 'READY_TO_IMPORT') {
          report.conflictCount += 1;
          report.results.push({
            personId: c.personId,
            screenDate: c.screenDate,
            status: 'conflict_preview',
            errorCode: check.status,
          });
        } else {
          const dmhtPreview = buildDmhtPayload({
            formData: c.record?.form_data || {},
            vitals: c.vitals,
            ageYears: computeAgeYears(c.person?.birth_date, c.screenDate),
            sex: String(c.person?.title || '').startsWith('นาย') ? '1' : '2',
            screenDate: c.screenDate,
            time: stamp().time,
            cfg,
          });
          report.results.push({
            personId: c.personId,
            screenDate: c.screenDate,
            status: 'READY_TO_IMPORT',
            visitMode: check.visitMode,
            codesToInsert: check.codesToInsert,
            skippedCodes: check.skippedCodes,
            vitalsFields: Object.keys(c.vitals || {}),
            dmhtEligible: Boolean(dmhtPreview.eligible),
            dmhtReason: dmhtPreview.eligible ? 'eligible' : dmhtPreview.reason,
          });
        }
        continue;
      }

      const revalidate = async () => {
        const fresh = await fetchApprovedCandidates(source, { personId: c.personId, limit: 1 });
        const fc = fresh.candidates[0];
        if (!fc || fc.preConflict) {
          throw new Error(fc?.preConflict || 'SOURCE_CHANGED');
        }
        if (
          fc.screenDate !== c.screenDate ||
          JSON.stringify(fc.hosxpPpCodes) !== JSON.stringify(c.hosxpPpCodes) ||
          JSON.stringify(fc.vitals) !== JSON.stringify(c.vitals)
        ) {
          throw new Error('SOURCE_CHANGED');
        }
      };

      try {
        const ledger = await writeScreening2570(db, {
          person: c.person,
          screenDate: c.screenDate,
          hosxpPpCodes: c.hosxpPpCodes,
          vitals: c.vitals,
          formData: c.record?.form_data || {},
          outlierIssues: c.outlierIssues,
          snapshot: c.snapshot,
          linkedIdentity: c.linkedIdentity || null,
          revalidate,
          cfg,
        });
        await acknowledgeOutcome(source, {
          personId: c.personId,
          status: 'synced',
          source: 'lan_auto',
          hosxpVn: ledger.vn,
          writtenCodes: ledger.writtenCodes,
          skippedCodes: ledger.skippedCodes,
          dmhtStatus: ledger.dmhtStatus,
          dmhtHeadId: ledger.dmhtHeadId,
          visitMode: ledger.visit_mode,
          importedAt: ledger.imported_at,
        });
        report.importedCount += 1;
        report.results.push({
          personId: c.personId,
          screenDate: c.screenDate,
          status: 'synced',
          hosxpVn: ledger.vn,
          visitMode: ledger.visit_mode,
          writtenCodes: ledger.writtenCodes,
          skippedCodes: ledger.skippedCodes,
          dmhtStatus: ledger.dmhtStatus,
          dmhtHeadId: ledger.dmhtHeadId,
          replayed: Boolean(ledger.replayed),
        });
      } catch (err) {
        const code = err?.message || 'HOSXP_IMPORT_FAILED';
        if (CONFLICT_CODES.has(code)) {
          await acknowledgeOutcome(source, {
            personId: c.personId,
            status: 'lan_conflict',
            errorCode: code,
            errorMessage: CONFLICT_LABELS_TH[code] || code,
          });
          report.conflictCount += 1;
          report.results.push({
            personId: c.personId,
            screenDate: c.screenDate,
            status: 'lan_conflict',
            errorCode: code,
          });
          continue;
        }
        throw err;
      }
    }

    return report;
  } finally {
    if (ownsDb) await db.end().catch(() => {});
  }
}

if (require.main === module) {
  runImport(readConfig(path.resolve(__dirname, '../.env.sync')))
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
      if (report.mode === 'blocked') process.exitCode = 2;
    })
    .catch((err) => {
      const safe = /^[A-Z][A-Z0-9_]+$/.test(err?.message || '')
        ? err.message
        : 'HOSXP_SCREENING2570_IMPORT_FAILED';
      console.error(safe);
      process.exitCode = 1;
    });
}

module.exports = {
  writeEnabled,
  CONFLICT_LABELS_TH,
  CONFLICT_CODES,
  fetchApprovedCandidates,
  acknowledgeOutcome,
  runImport,
};
