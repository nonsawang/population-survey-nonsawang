import { FISCAL_YEAR_2570 } from './health-screening-2570.mjs';
import {
  assessHepScreeningForHosxp,
  normalizeVirusResult,
  parseHepCloseIntentRow,
} from './hep-screening-hosxp.mjs';

export function bangkokToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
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

function parseDetailRow(row) {
  const pid = String(row?.target_id || '').trim();
  const parsed = parseJsonSafe(row?.details);
  if (!pid || !parsed) return null;
  const hbvResult = normalizeVirusResult(parsed.hbvResult);
  const hcvResult = normalizeVirusResult(parsed.hcvResult);
  if (!hbvResult && !hcvResult) return null;
  return {
    personId: pid,
    hbvResult,
    hcvResult,
    screenDate: String(parsed.screenDate || String(row.created_at || '').slice(0, 10)).trim(),
    servicePlaceTypeId: Number(parsed.servicePlaceTypeId) === 1 ? 1 : 2,
    note: String(parsed.note || '').trim(),
    recordedBy: String(parsed.recordedBy || row.username || '').trim(),
    updatedAt: parsed.updatedAt || row.created_at || null,
  };
}

function parseSyncRow(row) {
  const pid = String(row?.target_id || '').trim();
  const parsed = parseJsonSafe(row?.details);
  if (!pid || !parsed) return null;
  const allowed = new Set(['synced', 'approved_for_lan', 'lan_conflict', 'pending']);
  return {
    personId: pid,
    syncState: {
      status: allowed.has(parsed.status) ? parsed.status : 'pending',
      syncedAt: parsed.syncedAt || row.created_at || null,
      syncedBy: parsed.syncedBy || row.username || '',
      approvedAt: parsed.approvedAt || null,
      approvedBy: parsed.approvedBy || '',
      conflictAt: parsed.conflictAt || null,
      hosxpVn: parsed.hosxpVn || '',
      note: parsed.note || '',
      source: parsed.source || '',
      errorCode: parsed.errorCode || '',
      errorMessage: parsed.errorMessage || '',
      writtenViruses: Array.isArray(parsed.writtenViruses) ? parsed.writtenViruses : [],
      skippedViruses: Array.isArray(parsed.skippedViruses) ? parsed.skippedViruses : [],
    },
  };
}

export async function loadSinglePersonHepSnapshot(url, key, personId) {
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  const encoded = encodeURIComponent(String(personId || '').trim());
  const quoted = encodeURIComponent(`"${String(personId || '').trim().replace(/"/g, '')}"`);

  const [popRes, detailRes, syncRes, closeRes, s4TableRes, s4LogRes] = await Promise.all([
    fetch(
      `${url}/rest/v1/population?person_id=eq.${encoded}&select=person_id,cid,title,fname,lname,birth_date,moo,house,vhv,hep_screen,hep_date,updated_at&limit=1`,
      { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) }
    ),
    fetch(
      `${url}/rest/v1/activity_logs?action=eq.HEP_SCREENING_DETAIL&target_id=eq.${encoded}&select=target_id,details,username,created_at&order=created_at.desc,id.desc&limit=1`,
      { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) }
    ),
    fetch(
      `${url}/rest/v1/activity_logs?action=eq.HEP_HOSXP_SYNC&target_id=eq.${encoded}&select=target_id,details,username,created_at&order=created_at.desc,id.desc&limit=1`,
      { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) }
    ),
    fetch(
      `${url}/rest/v1/activity_logs?action=eq.HEP_CLOSE_INTENT&target_id=eq.${encoded}&select=target_id,details,user_id,username,created_at&order=created_at.desc,id.desc&limit=5`,
      { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) }
    ),
    fetch(
      `${url}/rest/v1/annual_health_screenings_2570?fiscal_year=eq.${FISCAL_YEAR_2570}&person_id=in.(${quoted})&select=person_id,screen_date,form_data,recorded_by,updated_at&limit=1`,
      { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) }
    ).catch(() => null),
    fetch(
      `${url}/rest/v1/activity_logs?action=eq.SCREENING_2570&target_id=eq.${encoded}&select=target_id,details,username,created_at&order=created_at.desc,id.desc&limit=5`,
      { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) }
    ).catch(() => null),
  ]);

  if (!popRes.ok) throw new Error('HEP_SOURCE_READ_FAILED');
  const popRows = await popRes.json().catch(() => []);
  const pop = Array.isArray(popRows) && popRows[0] ? popRows[0] : null;
  if (!pop) return null;

  const detailRows = detailRes.ok ? await detailRes.json().catch(() => []) : [];
  const syncRows = syncRes.ok ? await syncRes.json().catch(() => []) : [];
  const closeRows = closeRes.ok ? await closeRes.json().catch(() => []) : [];

  let annualS4Record = null;
  if (s4TableRes?.ok) {
    const tRows = await s4TableRes.json().catch(() => []);
    const r = tRows?.[0];
    if (r) {
      const s4 = r.form_data?.s4 || {};
      const hbvResult = normalizeVirusResult(s4.hbvResult);
      const hcvResult = normalizeVirusResult(s4.hbcResult ?? s4.hcvResult);
      if (hbvResult || hcvResult) {
        annualS4Record = {
          hbvResult,
          hcvResult,
          screenDate: String(r.screen_date || r.form_data?.screenDate || '').trim(),
          recordedBy: r.recorded_by || '',
          updatedAt: r.updated_at || null,
        };
      }
    }
  }
  if (!annualS4Record && s4LogRes?.ok) {
    const lRows = await s4LogRes.json().catch(() => []);
    for (const row of lRows || []) {
      const parsed = parseJsonSafe(row.details);
      if (!parsed?.formData) continue;
      if (parsed.fiscalYear && Number(parsed.fiscalYear) !== FISCAL_YEAR_2570) continue;
      const s4 = parsed.formData.s4 || {};
      const hbvResult = normalizeVirusResult(s4.hbvResult);
      const hcvResult = normalizeVirusResult(s4.hbcResult ?? s4.hcvResult);
      if (!hbvResult && !hcvResult) continue;
      annualS4Record = {
        hbvResult,
        hcvResult,
        screenDate: String(
          parsed.screenDate || parsed.formData.screenDate || String(row.created_at || '').slice(0, 10)
        ).trim(),
        recordedBy: parsed.recordedBy || row.username || '',
        updatedAt: parsed.updatedAt || row.created_at || null,
      };
      break;
    }
  }

  const detailRecord = detailRows[0] ? parseDetailRow(detailRows[0]) : null;
  const syncParsed = syncRows[0] ? parseSyncRow(syncRows[0]) : null;
  const parsedCloses = (Array.isArray(closeRows) ? closeRows : [])
    .map(parseHepCloseIntentRow)
    .filter(Boolean);
  const hosxpVn = String(syncParsed?.syncState?.hosxpVn || '').trim();
  const closeState =
    parsedCloses.find((c) => (hosxpVn ? c.vn === hosxpVn : Boolean(c.vn))) ||
    parsedCloses[0] ||
    null;

  const item = assessHepScreeningForHosxp({
    person: pop,
    detailRecord,
    annualS4Record,
    syncState: syncParsed?.syncState || null,
    closeState,
  });

  const today = bangkokToday();
  const hasTodayHep = !item.needsSplit && item.screenDate === today;
  const isApproved = ['approved_for_lan', 'synced'].includes(item.syncInfo.status);
  const isImported = item.queueStatus === 'synced' && Boolean(item.syncInfo.hosxpVn);

  const writtenViruses =
    item.syncInfo.writtenViruses?.length > 0
      ? item.syncInfo.writtenViruses
      : [item.hbvResult ? 'HBV' : null, item.hcvResult ? 'HCV' : null].filter(Boolean);
  const estimatedAmount =
    writtenViruses.length === 1
      ? 50
      : writtenViruses.length === 2
      ? 100
      : Number(item.hosxp?.estimatedPrice || 0);

  return {
    today,
    item,
    hasTodayHep,
    isApproved,
    isImported,
    writtenViruses,
    estimatedAmount,
    intent: item.closeInfo
      ? {
          id: item.closeInfo.intentId,
          state: item.closeInfo.state,
          vn: item.closeInfo.vn,
          awaitingVn: Boolean(item.closeInfo.awaitingVn && !item.closeInfo.vn),
          requestedAt: item.closeInfo.requestedAt,
          seq: item.closeInfo.seq || null,
          authenCode: item.closeInfo.authenCode || null,
          totalAmount: Number(item.closeInfo.totalAmount || estimatedAmount),
          updatedAt: item.closeInfo.updatedAt,
        }
      : null,
  };
}
