export const STATION_ONLINE_WINDOW_MS = 20000;
export const CARD_READ_TTL_DEFAULT_SECONDS = 90;
export const CARD_READ_TTL_MIN_SECONDS = 60;
export const CARD_READ_TTL_MAX_SECONDS = 120;
export const CARD_SOURCE_STORAGE_KEY = 'nonsawang.cardReaderSource.v1';

export function clampCardTtlSeconds(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return CARD_READ_TTL_DEFAULT_SECONDS;
  return Math.min(CARD_READ_TTL_MAX_SECONDS, Math.max(CARD_READ_TTL_MIN_SECONDS, Math.round(num)));
}

export function sanitizeStationId(raw) {
  const id = String(raw ?? '').trim();
  return /^[a-zA-Z0-9_-]{1,64}$/.test(id) ? id : '';
}

export function isValidThaiCid(rawCid) {
  const cid = String(rawCid ?? '').replace(/\D/g, '');
  if (!/^\d{13}$/.test(cid)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    sum += Number(cid[i]) * (13 - i);
  }
  const check = (11 - (sum % 11)) % 10;
  return check === Number(cid[12]);
}

export function normalizeCardPayload(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const cid = String(raw.cid ?? '').trim();
  if (!isValidThaiCid(cid)) return null;
  const birthYear = /^\d{4}$/.test(String(raw.birth_year ?? '').trim())
    ? String(raw.birth_year).trim()
    : '';
  const birthMonth = /^(0[1-9]|1[0-2])$/.test(String(raw.birth_month ?? '').trim())
    ? String(raw.birth_month).trim()
    : '';
  const birthDay = /^(0[1-9]|[12]\d|3[01])$/.test(String(raw.birth_day ?? '').trim())
    ? String(raw.birth_day).trim()
    : '';
  return {
    cid,
    title: String(raw.title ?? '').trim().slice(0, 60),
    fname: String(raw.fname ?? '').trim().slice(0, 120),
    lname: String(raw.lname ?? '').trim().slice(0, 120),
    birth_year: birthYear,
    birth_month: birthMonth,
    birth_day: birthDay,
  };
}

export function isStationOnline(station, nowMs = Date.now()) {
  if (!station || station.enabled !== true) return false;
  const rawSeen = station.last_seen ?? station.lastSeen;
  const seenMs = rawSeen ? Date.parse(rawSeen) : NaN;
  if (!Number.isFinite(seenMs)) return false;
  return nowMs - seenMs <= STATION_ONLINE_WINDOW_MS;
}

export function isCardFresh(expiresAt, nowMs = Date.now()) {
  if (!expiresAt) return false;
  const expMs = Date.parse(expiresAt);
  return Number.isFinite(expMs) && expMs > nowMs;
}

export function formatRemainingSeconds(expiresAt, nowMs = Date.now()) {
  if (!expiresAt) return 0;
  const expMs = Date.parse(expiresAt);
  if (!Number.isFinite(expMs)) return 0;
  return Math.max(0, Math.ceil((expMs - nowMs) / 1000));
}

export function buildStationSummary(row, nowMs = Date.now()) {
  if (!row || typeof row !== 'object') return null;
  const expiresAt = row.latest_card_expires_at || null;
  const hasFreshCard = Boolean(row.latest_card && isCardFresh(expiresAt, nowMs));
  return {
    id: String(row.id || ''),
    label: String(row.label || row.id || ''),
    online: isStationOnline(row, nowMs),
    readerReady: Boolean(row.reader_ready),
    readerName: row.reader_name ? String(row.reader_name) : '',
    lastSeen: row.last_seen || null,
    latestSeq: Number(row.latest_seq || 0),
    hasFreshCard,
    latestCardExpiresAt: hasFreshCard ? expiresAt : null,
  };
}
