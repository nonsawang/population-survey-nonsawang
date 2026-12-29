import {
  computeThaiMedSummary,
  maskCidForThaiMed,
  normalizeThaiMedServiceKind,
  parseThaiMedCloseIntentRow,
} from './thai-med-service.mjs';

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

export async function loadSinglePersonThaiMedSnapshot(url, key, personId, requestedKind = '') {
  const pid = String(personId || '').trim();
  if (!pid) return null;
  const targetKind = requestedKind ? normalizeThaiMedServiceKind(requestedKind) : '';
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  const encoded = encodeURIComponent(pid);

  const [popRes, svcRes, syncRes, closeRes] = await Promise.all([
    fetch(
      `${url}/rest/v1/population?person_id=eq.${encoded}&select=person_id,cid,title,fname,lname,birth_date,moo,house&limit=1`,
      { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) }
    ),
    fetch(
      `${url}/rest/v1/activity_logs?action=eq.THAI_MED_SERVICE&target_id=eq.${encoded}&select=id,target_id,details,username,created_at&order=created_at.desc,id.desc&limit=10`,
      { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) }
    ),
    fetch(
      `${url}/rest/v1/activity_logs?action=eq.THAI_MED_HOSXP_SYNC&target_id=eq.${encoded}&select=id,target_id,details,username,created_at&order=created_at.desc,id.desc&limit=10`,
      { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) }
    ),
    fetch(
      `${url}/rest/v1/activity_logs?action=eq.THAI_MED_CLOSE_INTENT&target_id=eq.${encoded}&select=id,target_id,details,user_id,username,created_at&order=created_at.desc,id.desc&limit=10`,
      { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) }
    ),
  ]);

  if (!popRes.ok) throw new Error('THAI_MED_SOURCE_READ_FAILED');
  const popRows = await popRes.json().catch(() => []);
  const pop = Array.isArray(popRows) && popRows[0] ? popRows[0] : null;
  if (!pop) return null;

  const today = bangkokToday();
  const svcRows = svcRes.ok ? await svcRes.json().catch(() => []) : [];
  const syncRows = syncRes.ok ? await syncRes.json().catch(() => []) : [];
  const closeRows = closeRes.ok ? await closeRes.json().catch(() => []) : [];

  let todayRec = null;
  for (const row of Array.isArray(svcRows) ? svcRows : []) {
    const parsed = parseJsonSafe(row.details);
    if (!parsed) continue;
    const sd = String(parsed.screenDate || '').trim().slice(0, 10);
    const rowKind = normalizeThaiMedServiceKind(parsed.serviceKind, parsed);
    if (sd === today && (!targetKind || rowKind === targetKind)) {
      todayRec = {
        id: row.id,
        ...parsed,
        serviceKind: rowKind,
        screenDate: sd,
        recordedBy: parsed.recordedBy || row.username || '',
        createdAt: row.created_at || null,
      };
      break;
    }
  }

  let todaySync = null;
  for (const row of Array.isArray(syncRows) ? syncRows : []) {
    const parsed = parseJsonSafe(row.details);
    if (!parsed) continue;
    const sd = String(parsed.screenDate || '').trim().slice(0, 10);
    const rowKind = normalizeThaiMedServiceKind(parsed.serviceKind);
    if (sd === today && (!targetKind || rowKind === targetKind)) {
      todaySync = {
        ...parsed,
        serviceKind: rowKind,
        screenDate: sd,
        loggedBy: row.username || '',
        loggedAt: row.created_at || null,
      };
      break;
    }
  }

  const parsedCloses = (Array.isArray(closeRows) ? closeRows : [])
    .map(parseThaiMedCloseIntentRow)
    .filter(Boolean);

  const hosxpVn = String(todaySync?.hosxpVn || '').trim();
  const closeState =
    (hosxpVn && parsedCloses.find((c) => c.vn === hosxpVn)) ||
    parsedCloses.find((c) => c.screenDate === today && (!targetKind || c.serviceKind === targetKind)) ||
    null;

  const hasTodayService = Boolean(todayRec);
  const syncStatus = String(todaySync?.status || '').trim();
  const isApproved = ['approved', 'synced'].includes(syncStatus);
  const isImported = syncStatus === 'synced' && Boolean(hosxpVn);

  const summary = todayRec ? computeThaiMedSummary(todayRec) : null;
  const estimatedAmount = todayRec
    ? Number(
        (
          todayRec.grandTotal !== undefined && todayRec.grandTotal !== null
            ? Number(todayRec.grandTotal)
            : Number(summary?.grandTotal || 0)
        ).toFixed(2)
      )
    : 0;

  return {
    today,
    person: {
      personId: pop.person_id,
      cid: pop.cid || '',
      maskedCid: maskCidForThaiMed(pop.cid),
      birthDate: pop.birth_date || '',
      name: `${pop.title || ''}${pop.fname || ''} ${pop.lname || ''}`.trim(),
      moo: pop.moo || '-',
      house: pop.house || '-',
    },
    record: todayRec,
    serviceKind: targetKind || normalizeThaiMedServiceKind(todayRec?.serviceKind, todayRec),
    hasTodayService,
    isApproved,
    isImported,
    hosxpVn: hosxpVn || null,
    syncStatus: syncStatus || (hasTodayService ? 'draft' : ''),
    syncError: String(todaySync?.error || '').trim(),
    estimatedAmount,
    serviceText: todayRec?.serviceText || summary?.serviceText || '',
    cc: todayRec?.cc || '',
    inHospcodeService: todayRec?.inHospcodeService === 'Y' ? 'Y' : 'N',
    intent: closeState
      ? {
          id: closeState.intentId,
          serviceKind: closeState.serviceKind || targetKind || 'massage',
          state: closeState.state,
          vn: closeState.vn,
          awaitingVn: Boolean(closeState.awaitingVn && !closeState.vn),
          requestedAt: closeState.requestedAt,
          seq: closeState.seq,
          authenCode: closeState.authenCode,
          totalAmount:
            closeState.totalAmount !== null ? Number(closeState.totalAmount) : estimatedAmount,
          updatedAt: closeState.updatedAt,
        }
      : null,
  };
}
