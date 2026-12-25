#!/usr/bin/env node
// Explicit New Person Registration -> HOSxP LAN connector.
// Default mode is strictly --dry-run (read-only). Actual writes require HOSXP_IMPORT_ENABLED=true,
// --write, --confirm-new-person-write, catalog verification, ledger installation, and staff approval.
const path = require('node:path');
const mysql = require('mysql2/promise');
const { createClient } = require('@supabase/supabase-js');
const { readEnvFile } = require('./remote-card-station.cjs');
const { requireServiceKey, isAllowedSourceUrl } = require('./lan-service-key.cjs');
const { resolveConfig } = require('./hosxp-new-person-config.cjs');
const { inspect } = require('./hosxp-new-person-preflight.cjs');
const {
  stamp,
  maskCid,
  targetCheck,
  writeNewPerson,
} = require('./hosxp-new-person-writer.cjs');

const CONFLICT_LABELS_TH = Object.freeze({
  NON_TEMP_PERSON_NOT_ALLOWED: 'ดำเนินการได้เฉพาะรายชื่อเพิ่มใหม่ (P-...) เท่านั้น',
  INVALID_CID: 'เลขบัตรประชาชน 13 หลักไม่ถูกต้องตามหลักเกณฑ์',
  MISSING_NAME: 'ชื่อหรือนามสกุลไม่ครบถ้วน',
  INVALID_BIRTH_DATE: 'วันเกิดไม่ถูกต้องหรือเกินวันที่ปัจจุบัน',
  MISSING_SEX: 'ยังไม่ได้ระบุเพศ (ชาย/หญิง)',
  INVALID_TYPE_AREA: 'ประเภทประชากร (TypeArea) ต้องเป็น 1, 3 หรือ 4',
  MISSING_PTTYPE: 'ยังไม่ได้ระบุสิทธิการรักษา (pttype)',
  MISSING_IN_AREA_ADDRESS: 'คนในเขตต้องระบุหมู่บ้านและบ้านเลขที่ให้ครบถ้วน',
  ALREADY_EXISTS_IN_HOSXP: 'พบเลขบัตรประชาชนนี้ใน HOSxP แล้ว (กรุณาใช้ปุ่มดึงจาก HOSxP แทนการออก HN ใหม่)',
  VILLAGE_NOT_FOUND: 'ไม่พบหมู่บ้านนี้ในตาราง village ของ HOSxP',
  WALKIN_HOUSE_NOT_FOUND: 'ไม่พบบ้านนอกเขตเริ่มต้น (หมู่ 0) ในตาราง house ของ HOSxP',
  HOUSE_NOT_FOUND_IN_HOSXP: 'ไม่พบบ้านเลขที่นี้ใน HOSxP — กรุณาตรวจบ้านใกล้เคียงหรือติ๊กยืนยันว่าเป็นบ้านปลูกใหม่จริง',
  HN_COLLISION_SERIAL_LAG: 'เลข PCU-HN ชนกับข้อมูลที่มีอยู่แล้วใน patient (กรุณาแจ้งแอดมินตรวจ serial PCU-HN)',
  PERSON_ID_COLLISION_SERIAL_LAG: 'เลข person_id ชนกับข้อมูลที่มีอยู่แล้วใน person (กรุณาแจ้งแอดมินตรวจ serial person_id)',
  REPLAY_PAYLOAD_CHANGED: 'ออก HN ใน Ledger แล้ว แต่ข้อมูลบนเว็บถูกแก้ไขภายหลัง กรุณาตรวจสอบใน HOSxP โดยตรง',
  CID_ALREADY_IN_LEDGER: 'เลขบัตรประชาชนนี้เคยถูกออก HN ผ่าน Ledger แล้ว',
  LEDGER_ORPHAN_REQUIRES_REVIEW: 'พบประวัติใน Ledger แต่ไม่พบ HN ในตาราง patient ของ HOSxP กรุณาตรวจสอบก่อนออก HN ใหม่',
  SOURCE_CHANGED: 'สถานะคิวบนเว็บถูกเปลี่ยนระหว่างรัน กรุณาตรวจสอบอีกครั้ง',
  IMPORT_BUSY: 'ระบบกำลังประมวลผลรายการนี้อยู่ กรุณารอสักครู่',
  PTTYPE_CATALOG_CHANGED: 'ไม่พบรหัสสิทธิการรักษาที่เปิดใช้งานในตาราง pttype ของ HOSxP',
});

const MALE_TITLES = new Set(['นาย', 'ด.ช.', 'ด.ช', 'เด็กชาย', 'พระ']);
const FEMALE_TITLES = new Set(['นาง', 'นางสาว', 'น.ส.', 'ด.ญ.', 'ด.ญ', 'เด็กหญิง', 'แม่ชี']);

function writeEnabled(config, args = process.argv) {
  return (
    config?.HOSXP_IMPORT_ENABLED === 'true' &&
    args.includes('--write') &&
    args.includes('--confirm-new-person-write')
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

function inferSexFromTitle(title) {
  const t = String(title || '').trim();
  if (MALE_TITLES.has(t)) return '1';
  if (FEMALE_TITLES.has(t)) return '2';
  return '';
}

function computeAgeYears(birthIso, todayIso) {
  if (!birthIso || !/^\d{4}-\d{2}-\d{2}/.test(String(birthIso))) return null;
  const [by, bm, bd] = String(birthIso).slice(0, 10).split('-').map(Number);
  const [ty, tm, td] = String(todayIso).slice(0, 10).split('-').map(Number);
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return age >= 0 && age <= 150 ? age : null;
}

function inferDefaultPttype(age, residencyType = '3') {
  if (String(residencyType || '').trim() === '4') return 'WA';
  if (Number.isFinite(age) && age >= 0) {
    if (age <= 12) return '71';
    if (age >= 60) return '77';
  }
  return '89';
}

function inferDefaultOccupation(age) {
  if (Number.isFinite(age) && age >= 4 && age <= 22) return '906';
  return '001';
}

function formatConflictMessage(code, detail) {
  const base = CONFLICT_LABELS_TH[code] || code;
  if (code === 'ALREADY_EXISTS_IN_HOSXP' && detail?.existingHn) {
    return `${base} (HN เดิม: ${detail.existingHn})`;
  }
  return base;
}

async function fetchLatestActionMap(source, action, { targetIds = null, limit = 2000 } = {}) {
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
    if (!row?.target_id || map.has(row.target_id)) continue;
    map.set(row.target_id, {
      ...parseDetails(row.details),
      loggedBy: row.username || '',
      loggedAt: row.created_at || '',
    });
  }
  return map;
}

async function fetchApprovedCandidates(source, { personId = null, limit = 5 } = {}) {
  const todayIso = stamp().date;
  const statusMap = await fetchLatestActionMap(source, 'HOSXP_NEW_PERSON_QUEUE_STATUS', {
    targetIds: personId ? [personId] : null,
  });

  const approvedEntries = [];
  for (const [targetId, state] of statusMap.entries()) {
    if (!String(targetId).startsWith('P-')) continue;
    if (state.status !== 'approved') continue;
    if (personId && targetId !== personId) continue;
    approvedEntries.push({ personId: targetId, state });
  }
  if (approvedEntries.length === 0) return { candidates: [] };

  approvedEntries.sort((a, b) =>
    String(a.state.approvedAt || a.state.loggedAt || '').localeCompare(
      String(b.state.approvedAt || b.state.loggedAt || '')
    )
  );

  const ids = approvedEntries.map((e) => e.personId);
  const { data: linkRows, error: linkErr } = await source
    .from('person_identity_links')
    .select('person_id,hn')
    .in('person_id', ids);
  if (linkErr) throw new Error('SOURCE_READ_FAILED');
  const linkedSet = new Set((linkRows || []).map((r) => r.person_id));

  const unlinkedEntries = approvedEntries.filter((e) => !linkedSet.has(e.personId));
  if (unlinkedEntries.length === 0) return { candidates: [] };

  const targetIds = unlinkedEntries.slice(0, Math.max(1, limit * 3)).map((e) => e.personId);
  const [{ data: popRows, error: popErr }, profileMap] = await Promise.all([
    source
      .from('population')
      .select('person_id,cid,title,fname,lname,birth_date,house,moo,vhv,residency_type,latitude,longitude')
      .in('person_id', targetIds)
      .like('person_id', 'P-%'),
    fetchLatestActionMap(source, 'HOSXP_NEW_PERSON_PROFILE', { targetIds }),
  ]);
  if (popErr) throw new Error('SOURCE_READ_FAILED');

  const popMap = new Map((popRows || []).map((p) => [p.person_id, p]));
  const candidates = [];

  for (const entry of unlinkedEntries) {
    const person = popMap.get(entry.personId);
    if (!person) continue;
    const savedProfile = profileMap.get(entry.personId) || {};
    const age = computeAgeYears(person.birth_date, todayIso);
    const residencyType = String(savedProfile.residencyType || person.residency_type || '3').trim();
    const profile = {
      sex: String(savedProfile.sex || inferSexFromTitle(person.title) || '').trim(),
      pttype: String(savedProfile.pttype || inferDefaultPttype(age, residencyType)).trim().toUpperCase(),
      hospmain: String(savedProfile.hospmain || '').replace(/\D/g, ''),
      occupation: String(savedProfile.occupation || inferDefaultOccupation(age)).trim() || '001',
      residencyType,
      allowCreateNewHouse:
        savedProfile.allowCreateNewHouse === true || entry.state.allowCreateNewHouse === true,
    };
    candidates.push({
      personId: entry.personId,
      person,
      profile,
      approvedAt: entry.state.approvedAt || entry.state.loggedAt || '',
      approvedBy: entry.state.approvedBy || entry.state.loggedBy || '',
    });
    if (candidates.length >= limit) break;
  }

  return { candidates };
}

async function logQueueStatus(source, personId, details) {
  await source.from('activity_logs').insert([
    {
      username: 'lan-new-person-sync',
      action: 'HOSXP_NEW_PERSON_QUEUE_STATUS',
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
          profile: c.profile,
          today,
          cfg,
        });
        results.push({
          personId: c.personId,
          maskedCid,
          status: chk.status,
          willCreateHouse: Boolean(chk.willCreateHouse),
          houseId: chk.houseId ?? null,
          existingHn: chk.existingHn ?? null,
        });
        if (chk.status !== 'READY_TO_IMPORT') conflictCount += 1;
        continue;
      }

      try {
        const res = await writeNewPerson(db, {
          person: c.person,
          profile: c.profile,
          cfg,
          revalidate: async () => {
            const latestMap = await fetchLatestActionMap(source, 'HOSXP_NEW_PERSON_QUEUE_STATUS', {
              targetIds: [c.personId],
              limit: 20,
            });
            const latest = latestMap.get(c.personId);
            if (!latest || latest.status !== 'approved') {
              throw new Error('SOURCE_CHANGED');
            }
            const { data: linkRow } = await source
              .from('person_identity_links')
              .select('person_id')
              .eq('person_id', c.personId)
              .limit(1);
            if (Array.isArray(linkRow) && linkRow.length > 0) {
              throw new Error('SOURCE_CHANGED');
            }
          },
        });

        // Auto-link back to Supabase via hosxp_registry_link RPC
        const { data: linkResult, error: linkErr } = await source.rpc('hosxp_registry_link', {
          p_rows: [
            {
              person_id: c.personId,
              cid: String(c.person.cid || '').trim(),
              hn: res.hn,
              hosxp_person_id: String(res.hosxpPersonId),
              birth_date: String(c.person.birth_date || '').trim().slice(0, 10),
            },
          ],
        });

        // Best-effort update on person_registration_requests
        try {
          await source
            .from('person_registration_requests')
            .update({ state: 'linked', updated_at: new Date().toISOString() })
            .eq('person_id', c.personId);
        } catch {
          // optional tracker table/row
        }

        await logQueueStatus(source, c.personId, {
          status: 'synced',
          hn: res.hn,
          hosxpPersonId: res.hosxpPersonId,
          houseId: res.houseId,
          createdNewHouse: Boolean(res.createdNewHouse),
          replayed: Boolean(res.replayed),
          linkResult: linkErr ? { error: linkErr.code || 'LINK_RPC_FAILED' } : linkResult,
          maskedCid,
          syncedAt: new Date().toISOString(),
        });

        importedCount += 1;
        results.push({
          personId: c.personId,
          maskedCid,
          status: 'synced',
          hn: res.hn,
          hosxpPersonId: res.hosxpPersonId,
          houseId: res.houseId,
          createdNewHouse: Boolean(res.createdNewHouse),
          replayed: Boolean(res.replayed),
          linked: !linkErr && Number(linkResult?.blocked || 0) === 0,
        });
      } catch (err) {
        conflictCount += 1;
        const code = String(err?.message || 'UNKNOWN_ERROR');
        const message = formatConflictMessage(code, err?.detail);
        try {
          await logQueueStatus(source, c.personId, {
            status: 'failed',
            code,
            error: message,
            existingHn: err?.detail?.existingHn || null,
            maskedCid,
            failedAt: new Date().toISOString(),
          });
        } catch {
          // best-effort status log
        }
        results.push({
          personId: c.personId,
          maskedCid,
          status: 'failed',
          code,
          existingHn: err?.detail?.existingHn || null,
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
    console.error('NEW_PERSON_IMPORT_FAILED:', err?.message || 'UNKNOWN');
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
