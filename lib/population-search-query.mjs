// Shared population search normalization, Thai title stripping, and PostgREST query builder.

const THAI_TITLE_PREFIX_RE =
  /^(?:นางสาว|เด็กชาย|เด็กหญิง|นาย|นาง|น\.ส\.|ด\.ช\.|ด\.ญ\.|นส\.|ดช\.|ดญ\.)(?=[ก-ฮเ-ไ])/;

const THAI_TITLE_ONLY_RE =
  /^(?:นางสาว|เด็กชาย|เด็กหญิง|นาย|นาง|น\.ส\.|ด\.ช\.|ด\.ญ\.|นส\.|ดช\.|ดญ\.)$/;

export function normalizePopulationSearch(raw) {
  return String(raw ?? '')
    .normalize('NFKC')
    .replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 0x0e50))
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeToken(raw) {
  return String(raw || '')
    .replace(/[\\*%_,()"]/g, '')
    .trim();
}

export function tokenizeThaiPersonQuery(raw) {
  const norm = normalizePopulationSearch(raw);
  if (!norm) return [];
  const rawParts = norm.split(' ').filter(Boolean);
  const nonTitleParts = rawParts.filter((p) => !THAI_TITLE_ONLY_RE.test(p));
  const chosen = nonTitleParts.length > 0 ? nonTitleParts : rawParts;
  const out = [];
  for (const part of chosen) {
    const stripped = part.replace(THAI_TITLE_PREFIX_RE, '');
    const safe = sanitizeToken(stripped);
    if (safe) out.push(safe);
    if (out.length >= 4) break;
  }
  return out;
}

export function buildPopulationSearchParams(
  rawQuery,
  { extraAndClauses = [], includeHouse = true, includeCidPartial = true } = {}
) {
  const q = normalizePopulationSearch(rawQuery);
  const andClauses = extraAndClauses.filter(Boolean);
  if (!q) {
    return { isExactCid: false, cidEq: '', andClauses };
  }

  const isNumericLike = /^[\d\s-]+$/.test(q);
  const digits = isNumericLike ? q.replace(/[\s-]/g, '') : '';

  if (isNumericLike && digits.length === 13) {
    return { isExactCid: true, cidEq: digits, andClauses };
  }

  if (isNumericLike && digits.length > 0) {
    if (includeCidPartial && digits.length >= 4 && digits.length <= 12) {
      const fields = [`cid.ilike.*${digits}*`];
      if (includeHouse) fields.push(`house.ilike.*${digits}*`);
      andClauses.push(`or(${fields.join(',')})`);
    } else if (includeHouse) {
      andClauses.push(`house.ilike.*${digits}*`);
    } else if (includeCidPartial) {
      andClauses.push(`cid.ilike.*${digits}*`);
    }
    return { isExactCid: false, cidEq: '', andClauses };
  }

  if (/^\d+\/\d+$/.test(q)) {
    const safeHouse = sanitizeToken(q);
    if (safeHouse && includeHouse) {
      andClauses.push(`house.ilike.*${safeHouse}*`);
    }
    return { isExactCid: false, cidEq: '', andClauses };
  }

  const tokens = tokenizeThaiPersonQuery(q);
  for (const tok of tokens) {
    const fields = [`fname.ilike.*${tok}*`, `lname.ilike.*${tok}*`];
    if (includeHouse) fields.push(`house.ilike.*${tok}*`);
    if (includeCidPartial && /^\d{4,13}$/.test(tok)) {
      fields.push(`cid.ilike.*${tok}*`);
    }
    andClauses.push(`or(${fields.join(',')})`);
  }

  return { isExactCid: false, cidEq: '', andClauses };
}

export function applyPopulationSearchToParams(params, rawQuery, opts = {}) {
  const result = buildPopulationSearchParams(rawQuery, opts);
  if (result.cidEq) {
    params.set('cid', `eq.${result.cidEq}`);
  }
  if (result.andClauses.length > 0) {
    params.set('and', `(${result.andClauses.join(',')})`);
  }
  return result;
}

export function buildAgeGroupBirthDateClause(ageGroup, todayIso) {
  if (!ageGroup || ageGroup === 'all') return null;
  const s = String(todayIso || '').slice(0, 10);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const md = `-${m[2]}-${m[3]}`;
  const beFallback = 'birth_date.gte.2400-01-01';

  if (ageGroup === '0-5') {
    return `or(birth_date.gte.${year - 6}${md},${beFallback})`;
  }
  if (ageGroup === '6-12') {
    return `or(and(birth_date.gte.${year - 13}${md},birth_date.lte.${year - 5}${md}),${beFallback})`;
  }
  if (ageGroup === '13-59') {
    return `or(and(birth_date.gte.${year - 60}${md},birth_date.lte.${year - 12}${md}),${beFallback})`;
  }
  if (ageGroup === '60+') {
    return `or(birth_date.lte.${year - 59}${md},${beFallback})`;
  }
  return null;
}
