// Explicit HBV/HCV Screening -> HOSxP LAN connector.
// Default mode is strictly --dry-run (read-only). Actual writes require HOSXP_IMPORT_ENABLED=true,
// --write, --confirm-hep-write, catalog verification, ledger table installation,
// and explicit staff approval ("approved_for_lan") in the web queue.
const path = require('node:path');
const mysql = require('mysql2/promise');
const { createClient } = require('@supabase/supabase-js');
const { readConfig } = require('./refresh-hosxp-review.cjs');
const { requireServiceKey, isAllowedSourceUrl } = require('./lan-service-key.cjs');
const cfg = require('./hosxp-hep-config.cjs');
const { inspect } = require('./hosxp-hep-preflight.cjs');
const {
  stamp,
  targetCheck,
  writeHepVisit,
} = require('./hosxp-hep-writer.cjs');
const { fetchIdentityLinksMap } = require('./hosxp-identity-link-helper.cjs');

const FISCAL_YEAR_2570 = 2570;

const CONFLICT_LABELS_TH = Object.freeze({
  SOURCE_EDITED_AFTER_APPROVAL:
    'ผลคัดกรอง HBV/HCV ถูกแก้ไขหลังอนุมัติส่ง LAN กรุณาตรวจสอบและอนุมัติใหม่',
  NEEDS_SPLIT_RESULTS:
    'ยังไม่มีผลแยก HBV / HCV รายตัว กรุณากดระบุผลแยก B/C ก่อนส่ง LAN',
  SCREENING_RECORD_NOT_FOUND: 'ไม่พบข้อมูลผลคัดกรอง HBV/HCV ในฐานข้อมูล',
  TEMP_PERSON_NOT_ALLOWED:
    'ยังเป็นรหัสชั่วคราว P-... ต้องขึ้นทะเบียนและรวมรหัสใน HOSxP ก่อน',
  IDENTITY_LINK_CHANGED:
    'ข้อมูลผูก HN ใน person_identity_links ไม่ตรงกับฐานข้อมูล HOSxP',
  INVALID_CID: 'เลขบัตรประชาชน 13 หลักไม่ถูกต้องตามหลักเกณฑ์',
  DUPLICATE_SOURCE_CID: 'พบเลขบัตรประชาชนซ้ำในฐานข้อมูลสำรวจ',
  SNAPSHOT_DUPLICATE_CID: 'พบเลขบัตรประชาชนซ้ำใน Snapshot HOSxP',
  INVALID_SCREEN_DATE: 'วันที่คัดกรองไม่ถูกต้องหรือเกินวันที่ปัจจุบัน',
  NO_HEP_RESULTS: 'ไม่มีผลตรวจ HBV หรือ HCV สำหรับนำเข้า',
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
  ALL_HEP_ALREADY_EXIST:
    'ประวัติตรวจ HBV/HCV ทั้งหมดที่เลือกมีบันทึกใน HOSxP แล้ว (ตรวจซ้ำตลอดชีพ)',
  ALL_HEP_ALREADY_EXIST_THIS_FY:
    'ประวัติตรวจ HBV/HCV ของ อสม./กลุ่มเสี่ยง ครบแล้วในปีงบประมาณนี้',
  INVALID_BIRTH_DATE: 'วันเกิดไม่สอดคล้องกับวันที่คัดกรอง',
  VN_COLLISION_RETRY: 'เลข VN ชนกันในวินาทีเดียวกัน กรุณารันใหม่อีกครั้ง',
  REPLAY_PAYLOAD_CHANGED:
    'ผลคัดกรอง HBV/HCV เปลี่ยนไปจากรอบที่เคยนำเข้าลง Ledger แล้ว',
  SOURCE_CHANGED: 'ข้อมูลต้นทางมีการเปลี่ยนแปลงระหว่างการนำเข้า',
});

const CONFLICT_CODES = new Set(Object.keys(CONFLICT_LABELS_TH));

function writeEnabled(config, args = process.argv) {
  return (
    config?.HOSXP_IMPORT_ENABLED === 'true' &&
    args.includes('--write') &&
    args.includes('--confirm-hep-write')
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

async function fetchApprovedCandidates(source, { personId = null, limit = 5 } = {}) {
  let logQuery = source
    .from('activity_logs')
    .select('id,target_id,details,username,created_at')
    .eq('action', 'HEP_HOSXP_SYNC')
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
  const [detailLogs, tableS4Rows, fallbackS4Logs, popRows, vhvRows, linksMap] = await Promise.all([
    readSupabase(
      source
        .from('activity_logs')
        .select('id,target_id,details,username,created_at')
        .eq('action', 'HEP_SCREENING_DETAIL')
        .in('target_id', targetIds)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
    ).catch(() => []),
    readOptionalTable(
      source
        .from('annual_health_screenings_2570')
        .select('person_id,screen_date,form_data,recorded_by,updated_at')
        .eq('fiscal_year', FISCAL_YEAR_2570)
        .in('person_id', targetIds)
    ),
    readSupabase(
      source
        .from('activity_logs')
        .select('id,target_id,details,username,created_at')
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
    readOptionalTable(source.from('vhv_data').select('name')),
  ]);

  const normVhvName = (raw) =>
    String(raw || '')
      .trim()
      .replace(/^(นางสาว|น\.ส\.|นาง|นาย|ด\.ช\.|ด\.ญ\.)\s*/, '')
      .replace(/\s+/g, ' ');
  const vhvNameSet = new Set(
    (vhvRows || []).map((v) => normVhvName(v.name)).filter(Boolean)
  );

  const detailMap = new Map();
  for (const log of detailLogs || []) {
    const pid = String(log.target_id || '').trim();
    if (!pid || detailMap.has(pid)) continue;
    const parsed = parseJsonSafe(log.details);
    if (!parsed) continue;
    const hbvResult = cfg.normalizeVirusResult(parsed.hbvResult);
    const hcvResult = cfg.normalizeVirusResult(parsed.hcvResult);
    if (!hbvResult && !hcvResult) continue;
    detailMap.set(pid, {
      hbvResult,
      hcvResult,
      screenDate: String(parsed.screenDate || String(log.created_at || '').slice(0, 10)).trim(),
      servicePlaceTypeId: Number(parsed.servicePlaceTypeId) === 1 ? 1 : 2,
      allowAnnualRepeat: parsed.allowAnnualRepeat === true,
      updatedAt: parsed.updatedAt || log.created_at || null,
      source: 'HEP_SCREENING_DETAIL',
    });
  }

  const s4Map = new Map();
  for (const r of tableS4Rows || []) {
    const pid = String(r.person_id || '').trim();
    if (!pid || s4Map.has(pid)) continue;
    const s4 = r.form_data?.s4 || {};
    const hbvResult = cfg.normalizeVirusResult(s4.hbvResult);
    const hcvResult = cfg.normalizeVirusResult(s4.hbcResult ?? s4.hcvResult);
    if (!hbvResult && !hcvResult) continue;
    s4Map.set(pid, {
      hbvResult,
      hcvResult,
      screenDate: String(r.screen_date || r.form_data?.screenDate || '').trim(),
      servicePlaceTypeId: cfg.mapping.defaultServicePlaceTypeId,
      updatedAt: r.updated_at || null,
      source: 'SCREENING_2570',
    });
  }
  for (const log of fallbackS4Logs || []) {
    const pid = String(log.target_id || '').trim();
    if (!pid || s4Map.has(pid)) continue;
    const parsed = parseJsonSafe(log.details);
    if (!parsed?.formData) continue;
    if (parsed.fiscalYear && Number(parsed.fiscalYear) !== FISCAL_YEAR_2570) continue;
    const s4 = parsed.formData.s4 || {};
    const hbvResult = cfg.normalizeVirusResult(s4.hbvResult);
    const hcvResult = cfg.normalizeVirusResult(s4.hbcResult ?? s4.hcvResult);
    if (!hbvResult && !hcvResult) continue;
    s4Map.set(pid, {
      hbvResult,
      hcvResult,
      screenDate: String(
        parsed.screenDate || parsed.formData.screenDate || String(log.created_at || '').slice(0, 10)
      ).trim(),
      servicePlaceTypeId: cfg.mapping.defaultServicePlaceTypeId,
      updatedAt: parsed.updatedAt || log.created_at || null,
      source: 'SCREENING_2570',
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
    const resolvedRecord = detailMap.get(pid) || s4Map.get(pid) || null;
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

    const screenDate = String(resolvedRecord?.screenDate || '').trim();
    const hbvResult = resolvedRecord?.hbvResult || '';
    const hcvResult = resolvedRecord?.hcvResult || '';
    const servicePlaceTypeId =
      Number(resolvedRecord?.servicePlaceTypeId) === 1 ? 1 : cfg.mapping.defaultServicePlaceTypeId;

    const recMs = Date.parse(resolvedRecord?.updatedAt || '');
    const approvedMs = Date.parse(approval.approvedAt || '');
    const sourceEditedAfterApproval =
      Number.isFinite(recMs) && Number.isFinite(approvedMs) && recMs > approvedMs + 2000;

    let preConflict = null;
    if (!resolvedRecord || (!hbvResult && !hcvResult)) preConflict = 'NEEDS_SPLIT_RESULTS';
    else if (sourceEditedAfterApproval) preConflict = 'SOURCE_EDITED_AFTER_APPROVAL';
    else if (dupCount > 1) preConflict = 'DUPLICATE_SOURCE_CID';
    else if (snapshotDuplicate) preConflict = 'SNAPSHOT_DUPLICATE_CID';

    const personFullNorm = normVhvName(`${person.fname || ''} ${person.lname || ''}`);
    const isVhvByDirectory = Boolean(personFullNorm && vhvNameSet.has(personFullNorm));
    const allowAnnualRepeat = Boolean(resolvedRecord?.allowAnnualRepeat || isVhvByDirectory);

    return {
      personId: pid,
      approval,
      person,
      linkedIdentity: linksMap.get(pid) || null,
      snapshot,
      screenDate,
      hbvResult,
      hcvResult,
      servicePlaceTypeId,
      allowAnnualRepeat,
      isVhvByDirectory,
      recordSource: resolvedRecord?.source || null,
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
      status: 'synced',
      source: 'lan_auto',
      syncedAt: outcome.syncedAt || nowIso,
      syncedBy: outcome.syncedBy || 'LAN Auto-Import',
      hosxpVn: outcome.hosxpVn || '',
      writtenViruses: Array.isArray(outcome.writtenViruses) ? outcome.writtenViruses : [],
      skippedViruses: Array.isArray(outcome.skippedViruses) ? outcome.skippedViruses : [],
      ppCodes: Array.isArray(outcome.ppCodes) ? outcome.ppCodes : [],
      totalFee: Number(outcome.totalFee || 0),
      importedAt: outcome.importedAt || '',
      note: outcome.note || '',
    };
  } else {
    const code = outcome.errorCode || 'LAN_CONFLICT';
    details = {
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
      username: 'lan-hosxp-hep',
      action: 'HEP_HOSXP_SYNC',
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
        let ledgerRows = [];
        if (preflight.ledgerInstalled) {
          const [rows] = await db.execute(
            'SELECT ledger_key,virus_type,vn,screen_date,lab_result,pp_special_code FROM survey_hep_import_ledger WHERE person_id=?',
            [c.personId]
          );
          ledgerRows = rows || [];
        }
        const { thaiFiscalYearRange } = require('./hosxp-hep-writer.cjs');
        const fy = c.allowAnnualRepeat ? thaiFiscalYearRange(c.screenDate) : null;
        const scopedLedgerRows = fy
          ? ledgerRows.filter((r) => {
              const d = String(r.screen_date || '').slice(0, 10);
              return d >= fy.start && d <= fy.end;
            })
          : ledgerRows;
        const requested = cfg.buildRequestedViruses({
          hbvResult: c.hbvResult,
          hcvResult: c.hcvResult,
        });
        const ledgerSet = new Set(scopedLedgerRows.map((r) => String(r.virus_type).trim()));
        if (requested.length > 0 && requested.every((v) => ledgerSet.has(v.virus))) {
          report.results.push({
            personId: c.personId,
            screenDate: c.screenDate,
            status: 'ALREADY_IN_LEDGER',
            hosxpVn: scopedLedgerRows[0]?.vn || '',
            writtenViruses: [...ledgerSet],
          });
          continue;
        }

        await db.query('START TRANSACTION READ ONLY');
        let check;
        try {
          check = await targetCheck(db, {
            person: c.person,
            screenDate: c.screenDate,
            hbvResult: c.hbvResult,
            hcvResult: c.hcvResult,
            servicePlaceTypeId: c.servicePlaceTypeId,
            allowAnnualRepeat: c.allowAnnualRepeat,
            linkedIdentity: c.linkedIdentity || null,
            snapshot: c.snapshot,
            today,
            checkLedger: Boolean(preflight.ledgerInstalled),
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
            skippedViruses: check.skippedViruses || [],
          });
        } else {
          report.results.push({
            personId: c.personId,
            screenDate: c.screenDate,
            status: 'READY_TO_IMPORT',
            virusesToWrite: check.virusesToWrite.map((v) => v.virus),
            skippedViruses: check.skippedViruses,
            ppCodes: check.virusesToWrite.map((v) => v.ppCode),
            estimatedPrice: check.estimatedPrice,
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
          fc.hbvResult !== c.hbvResult ||
          fc.hcvResult !== c.hcvResult ||
          fc.servicePlaceTypeId !== c.servicePlaceTypeId
        ) {
          throw new Error('SOURCE_CHANGED');
        }
      };

      try {
        const ledger = await writeHepVisit(db, {
          person: c.person,
          screenDate: c.screenDate,
          hbvResult: c.hbvResult,
          hcvResult: c.hcvResult,
          servicePlaceTypeId: c.servicePlaceTypeId,
          allowAnnualRepeat: c.allowAnnualRepeat,
          linkedIdentity: c.linkedIdentity || null,
          snapshot: c.snapshot,
          revalidate,
          cfg,
        });
        await acknowledgeOutcome(source, {
          personId: c.personId,
          status: 'synced',
          source: 'lan_auto',
          hosxpVn: ledger.vn,
          writtenViruses: ledger.writtenViruses,
          skippedViruses: ledger.skippedViruses,
          ppCodes: ledger.ppCodes,
          totalFee: ledger.totalFee,
          importedAt: ledger.imported_at,
        });
        report.importedCount += 1;
        report.results.push({
          personId: c.personId,
          screenDate: c.screenDate,
          status: 'synced',
          hosxpVn: ledger.vn,
          writtenViruses: ledger.writtenViruses,
          skippedViruses: ledger.skippedViruses,
          ppCodes: ledger.ppCodes,
          totalFee: ledger.totalFee,
          replayed: Boolean(ledger.replayed),
        });
      } catch (err) {
        const code = err?.message || 'HOSXP_HEP_IMPORT_FAILED';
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
        : 'HOSXP_HEP_IMPORT_FAILED';
      console.error(safe);
      process.exitCode = 1;
    });
}

module.exports = {
  writeEnabled,
  CONFLICT_LABELS_TH,
  CONFLICT_CODES,
  readOptionalTable,
  fetchApprovedCandidates,
  acknowledgeOutcome,
  runImport,
};
