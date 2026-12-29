export function bangkokTodayIso(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now instanceof Date ? now : new Date(now));
}

export function isTodayFilterActive(dateFrom, dateTo, today = bangkokTodayIso()) {
  return Boolean(today && String(dateFrom || '') === today && String(dateTo || '') === today);
}

export function toggleTodayDateRange(dateFrom, dateTo, today = bangkokTodayIso()) {
  if (isTodayFilterActive(dateFrom, dateTo, today)) {
    return { dateFrom: '', dateTo: '' };
  }
  return { dateFrom: today, dateTo: today };
}

export function filterBatchApprovableThaiMed(items = [], maxItems = 100, linkedPersonIdSet = null) {
  const seen = new Set();
  const valid = [];
  let skippedTemp = 0;

  for (const raw of Array.isArray(items) ? items : []) {
    const personId = String(raw?.personId || '').trim();
    const screenDate = String(raw?.screenDate || '').trim().slice(0, 10);
    const serviceKind = String(raw?.serviceKind || '').trim().toLowerCase() === 'herbal' ? 'herbal' : 'massage';
    if (!personId || !/^\d{4}-\d{2}-\d{2}$/.test(screenDate)) continue;
    const key = `${personId}:${screenDate}:${serviceKind}`;
    if (seen.has(key)) continue;
    seen.add(key);

    if (personId.startsWith('P-') && !(linkedPersonIdSet && linkedPersonIdSet.has(personId))) {
      skippedTemp += 1;
      continue;
    }

    valid.push({ personId, screenDate, serviceKind });
    if (valid.length >= maxItems) break;
  }

  return { valid, skippedTemp };
}
