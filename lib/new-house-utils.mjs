const THAI_HOUSE_COLLATOR = new Intl.Collator('th', { numeric: true });

/** Convert Thai numerals (๐-๙) in a string to ASCII digits (0-9). */
export function toArabicDigits(value) {
  return String(value ?? '').replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 3664));
}

/**
 * Normalize a Thai house number by stripping prefixes, converting separators,
 * and removing leading zeros from numeric segments.
 */
export function normalizeHouseNo(raw) {
  let s = toArabicDigits(raw).trim();
  if (!s || s === '-') return '';

  s = s
    .replace(/^(?:บ้านเลขที่|เลขที่|บ้าน|บ\.)\s*/i, '')
    .replace(/\s+(?:หมู่ที่|หมู่|ม\.)\s*\d+\s*$/i, '')
    .trim();

  // Collapse whitespace around slash and dash, and treat digits-digits as digits/digits
  s = s.replace(/\s*\/\s*/g, '/').replace(/\s*-\s*/g, '-');
  s = s.replace(/(\d+)-(\d+)/g, '$1/$2');
  s = s.replace(/\s+/g, '');

  // Strip leading zeros per slash-separated segment while keeping single '0'
  return s
    .split('/')
    .map((part) => {
      if (!part) return '';
      if (/^\d+$/.test(part)) return String(Number(part));
      return part.replace(/^0+(?=\d)/, '');
    })
    .filter(Boolean)
    .join('/');
}

/** Return the primary house number segment before any slash. */
export function houseBaseNumber(raw) {
  const norm = normalizeHouseNo(raw);
  if (!norm) return '';
  return norm.split('/')[0] || '';
}

/**
 * Find similar existing houses in a village to help prevent duplicate house creation
 * or merge mistyped house numbers.
 */
export function findSimilarHouses(inputHouse, houseEntries = [], limit = 5) {
  const rawInput = String(inputHouse ?? '').trim();
  const normInput = normalizeHouseNo(rawInput);
  const baseInput = houseBaseNumber(rawInput);
  if (!rawInput || !normInput || !Array.isArray(houseEntries)) return [];

  const results = [];
  for (const entry of houseEntries) {
    const rawEntry = String(entry?.house ?? '').trim();
    if (!rawEntry || rawEntry === '-' || rawEntry === rawInput) continue;

    const normEntry = normalizeHouseNo(rawEntry);
    if (!normEntry) continue;
    const baseEntry = houseBaseNumber(rawEntry);

    let score = 0;
    let matchCode = '';
    let matchReason = '';

    if (normEntry === normInput) {
      score = 100;
      matchCode = 'exact_normalized';
      matchReason = 'เลขที่บ้านตรงกัน (รูปแบบต่างกัน)';
    } else if (baseInput && baseEntry && baseInput === baseEntry) {
      score = 80;
      matchCode = 'same_base';
      matchReason = 'บ้านเลขที่หลักเดียวกัน';
    } else if (
      normInput.length >= 2 &&
      (normEntry.startsWith(normInput) || normEntry.includes(normInput) || normInput.includes(normEntry))
    ) {
      score = 60;
      matchCode = 'contains';
      matchReason = 'บ้านเลขที่ใกล้เคียง';
    }

    if (score > 0) {
      results.push({
        house: rawEntry,
        moo: String(entry?.moo ?? '').trim(),
        memberCount: Number(entry?.memberCount || 0),
        headName: String(entry?.headName || '').trim(),
        hasGps: Boolean(entry?.hasGps),
        normalizedHouse: normEntry,
        score,
        matchCode,
        matchReason,
      });
    }
  }

  results.sort(
    (a, b) =>
      b.score - a.score ||
      b.memberCount - a.memberCount ||
      THAI_HOUSE_COLLATOR.compare(a.house, b.house)
  );
  return results.slice(0, limit);
}

/** Normalize a person's name token for case-insensitive whitespace-collapsed comparison. */
export function normalizePersonNameToken(value) {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}
