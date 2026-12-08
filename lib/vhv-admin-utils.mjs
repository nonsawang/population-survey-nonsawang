const DEFAULT_APP_URL = 'https://population-survey-nonsawang.vercel.app/login';

export function toArabicDigits(value) {
  return String(value ?? '').replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 3664));
}

export function cleanCidDigits(value) {
  return toArabicDigits(value).replace(/\D/g, '').slice(0, 13);
}

export function buildVhvUsername(cid) {
  const digits = cleanCidDigits(cid);
  return digits.length === 13 ? `vhv${digits.slice(-6)}` : '';
}

export function normalizeVhvName(name) {
  return String(name ?? '')
    .trim()
    .replace(/\s+/g, ' ');
}

export function parseMooList(mooInput) {
  const raw = Array.isArray(mooInput) ? mooInput.join(',') : toArabicDigits(mooInput);
  const seen = new Set();
  const out = [];
  for (const part of String(raw || '').split(',')) {
    const item = part.trim();
    if (!/^[0-9]+$/.test(item)) continue;
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

export function computeVhvSyncDiff({
  oldName = '',
  oldMoos = [],
  newName = '',
  newMoos = [],
  isActive = true,
} = {}) {
  const normOldName = normalizeVhvName(oldName);
  const normNewName = normalizeVhvName(newName);
  const oldList = parseMooList(oldMoos);
  const newList = parseMooList(newMoos);

  const toEnsure = [];
  const ensureKeys = new Set();

  if (isActive && normNewName) {
    for (const moo of newList) {
      const key = `${normNewName}::${moo}`;
      if (ensureKeys.has(key)) continue;
      ensureKeys.add(key);
      toEnsure.push({ name: normNewName, moo });
    }
  }

  const toDelete = [];
  const deleteKeys = new Set();
  if (normOldName) {
    for (const moo of oldList) {
      const key = `${normOldName}::${moo}`;
      if (ensureKeys.has(key) || deleteKeys.has(key)) continue;
      deleteKeys.add(key);
      toDelete.push({ name: normOldName, moo });
    }
  }

  return { toDelete, toEnsure };
}

export function buildVhvInviteMessage({ displayName, username, moo, appUrl } = {}) {
  const cleanName = normalizeVhvName(displayName) || 'อสม.';
  const cleanUser = String(username || '').trim();
  const mooList = parseMooList(moo);
  const mooLabel = mooList.length ? `หมู่ที่ ${mooList.join(', ')}` : String(moo || '').trim() || '-';
  const loginUrl = String(appUrl || '').trim() || DEFAULT_APP_URL;

  return [
    `บัญชี อสม. สำหรับระบบสำรวจประชากร รพ.สต.บ้านโนนสว่าง`,
    `ชื่อ-สกุล: ${cleanName} (${mooLabel})`,
    `ลิงก์เข้าใช้งาน: ${loginUrl}`,
    `ชื่อผู้ใช้ (Username): ${cleanUser || '-'}`,
    `รหัสผ่านเริ่มต้น: เลขบัตรประชาชน 13 หลักของตนเอง (ไม่ต้องขีด)`,
    `หมายเหตุ: เมื่อเข้าสู่ระบบครั้งแรกแล้ว สามารถกด "ผูกบัญชี LINE" เพื่อให้ครั้งถัดไปแตะเข้าผ่าน LINE ได้เลย`,
  ].join('\n');
}

export function stripThaiVhvPrefix(name) {
  let current = normalizeVhvName(name);
  const prefixRe = /^(?:อสม\.?\s+|อสม\.|นางสาว\s*|น\.ส\.\s*|นาง\s*|นาย\s*|ด\.ญ\.\s*|ด\.ช\.\s*)/i;
  for (let i = 0; i < 4; i += 1) {
    const next = current.replace(prefixRe, '').trim();
    if (next === current) break;
    current = next;
  }
  return normalizeVhvName(current);
}

export function levenshteinDistance(a, b) {
  const s = String(a ?? '');
  const t = String(b ?? '');
  const m = s.length;
  const n = t.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    const chS = s[i - 1];
    for (let j = 1; j <= n; j += 1) {
      const cost = chS === t[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

export function suggestMatchingActiveVhv(rawName, activeVhvs = [], houseMoos = []) {
  const normRaw = normalizeVhvName(rawName);
  const strippedRaw = stripThaiVhvPrefix(rawName);
  if (!normRaw && !strippedRaw) return null;

  const rawFirst = (strippedRaw.split(' ')[0] || '').trim();
  const houseMooSet = new Set(parseMooList(houseMoos));

  let best = null;
  for (const v of activeVhvs) {
    if (!v || v.is_active === false) continue;
    const normTarget = normalizeVhvName(v.display_name);
    if (!normTarget) continue;
    const strippedTarget = stripThaiVhvPrefix(normTarget);
    const tgtFirst = (strippedTarget.split(' ')[0] || '').trim();

    let baseScore = 0;
    let matchReason = '';

    if (normRaw && normRaw === normTarget) {
      baseScore = 100;
      matchReason = 'เว้นวรรคต่างกัน';
    } else if (strippedRaw && strippedRaw === strippedTarget) {
      baseScore = 90;
      matchReason = 'คำนำหน้าต่างกัน';
    } else {
      const dist =
        strippedRaw.length >= 4 && strippedTarget.length >= 4
          ? levenshteinDistance(strippedRaw, strippedTarget)
          : 999;
      const sameFirst = rawFirst.length >= 3 && rawFirst === tgtFirst;
      if (sameFirst || dist <= 2) {
        baseScore = dist === 1 ? 75 : dist === 2 ? 72 : 70;
        matchReason = 'สะกดใกล้เคียง';
      }
    }

    if (baseScore === 0) continue;
    const vMoos = parseMooList(v.moo);
    const mooBonus = vMoos.some((m) => houseMooSet.has(m)) ? 10 : 0;
    const totalScore = baseScore + mooBonus;

    if (!best || totalScore > best.score) {
      best = {
        id: v.id,
        display_name: v.display_name,
        moo: v.moo || '',
        matchReason,
        score: totalScore,
      };
    }
  }

  if (!best) return null;
  const { score: _omitScore, ...result } = best;
  return result;
}

function compareHouseValues(a, b) {
  const mooNumA = Number(a.moo);
  const mooNumB = Number(b.moo);
  if (Number.isFinite(mooNumA) && Number.isFinite(mooNumB) && mooNumA !== mooNumB) {
    return mooNumA - mooNumB;
  }
  if (a.moo !== b.moo) {
    return String(a.moo).localeCompare(String(b.moo), 'th', { numeric: true });
  }
  return String(a.house).localeCompare(String(b.house), 'th', { numeric: true });
}

export function groupHousesFromPopulation(rows = []) {
  const groups = new Map();

  for (const r of rows) {
    const moo = String(r?.moo ?? '').trim();
    const house = String(r?.house ?? '').trim();
    if (!house) continue;

    const key = `${moo}::${house}`;
    let entry = groups.get(key);
    if (!entry) {
      entry = {
        key,
        moo,
        house,
        memberCount: 0,
        headName: '',
        fallbackName: '',
        previewNames: [],
        seenNames: new Set(),
      };
      groups.set(key, entry);
    }

    entry.memberCount += 1;
    const fullName = `${r?.title || ''}${r?.fname || ''} ${r?.lname || ''}`
      .trim()
      .replace(/\s+/g, ' ');
    if (fullName) {
      if (!entry.fallbackName) entry.fallbackName = fullName;
      if (!entry.headName && String(r?.relation || '').trim() === 'เจ้าบ้าน') {
        entry.headName = fullName;
      }
      if (entry.previewNames.length < 3 && !entry.seenNames.has(fullName)) {
        entry.seenNames.add(fullName);
        entry.previewNames.push(fullName);
      }
    }
  }

  return Array.from(groups.values())
    .map((g) => ({
      key: g.key,
      moo: g.moo,
      house: g.house,
      memberCount: g.memberCount,
      headName: g.headName || g.fallbackName || '-',
      previewNames: g.previewNames,
    }))
    .sort(compareHouseValues);
}

export function analyzeVhvSyncHealth({
  vhvUsers = [],
  vhvDataRows = [],
  populationRows = [],
} = {}) {
  const activeVhvs = vhvUsers.filter((u) => u && u.is_active !== false);
  const inactiveVhvs = vhvUsers.filter((u) => u && u.is_active === false);

  const exactActiveNameSet = new Set(activeVhvs.map((u) => String(u.display_name || '')));
  const activeNormNameSet = new Set(
    activeVhvs.map((u) => normalizeVhvName(u.display_name)).filter(Boolean)
  );
  const activeNormMooSet = new Set();
  for (const u of activeVhvs) {
    const norm = normalizeVhvName(u.display_name);
    if (!norm) continue;
    for (const m of parseMooList(u.moo)) {
      activeNormMooSet.add(`${norm}::${m}`);
    }
  }

  const inactiveByNorm = new Map();
  for (const u of inactiveVhvs) {
    const norm = normalizeVhvName(u.display_name);
    if (norm && !inactiveByNorm.has(norm)) {
      inactiveByNorm.set(norm, u);
    }
  }

  // Category A: Orphan / misspelled names in population.vhv
  const orphanGroups = new Map();
  for (const r of populationRows) {
    const raw = String(r?.vhv ?? '');
    const trimmed = raw.trim();
    if (!trimmed || trimmed === '-' || trimmed === 'ไม่ระบุ') continue;
    if (exactActiveNameSet.has(raw)) continue;

    const norm = normalizeVhvName(raw);
    let entry = orphanGroups.get(norm);
    if (!entry) {
      entry = {
        normName: norm,
        rawNames: new Set(),
        houses: new Set(),
        personCount: 0,
        moos: new Set(),
      };
      orphanGroups.set(norm, entry);
    }
    entry.rawNames.add(raw);
    entry.personCount += 1;
    const moo = String(r?.moo ?? '').trim();
    const house = String(r?.house ?? '').trim();
    if (moo) entry.moos.add(moo);
    if (house) entry.houses.add(`${moo}::${house}`);
  }

  const orphanPopulationNames = Array.from(orphanGroups.values())
    .map((g) => {
      const moos = Array.from(g.moos).sort((a, b) =>
        a.localeCompare(b, 'th', { numeric: true })
      );
      const inactiveUser = inactiveByNorm.get(g.normName) || null;
      return {
        normName: g.normName,
        rawNames: Array.from(g.rawNames),
        houseCount: g.houses.size,
        personCount: g.personCount,
        moos,
        isInactiveAccount: Boolean(inactiveUser),
        inactiveUserId: inactiveUser ? inactiveUser.id : null,
        suggestedVhv: suggestMatchingActiveVhv(g.normName, activeVhvs, moos),
      };
    })
    .sort((a, b) => {
      if (b.houseCount !== a.houseCount) return b.houseCount - a.houseCount;
      return a.normName.localeCompare(b.normName, 'th');
    });

  // Category B: Stale rows in vhv_data
  const staleVhvDataRows = [];
  const vhvDataNormMooSet = new Set();
  for (const row of vhvDataRows) {
    const rawName = String(row?.name ?? '');
    const normName = normalizeVhvName(rawName);
    const moo = String(row?.moo ?? '').trim();
    if (normName && moo) {
      vhvDataNormMooSet.add(`${normName}::${moo}`);
    }
    if (normName && moo && activeNormMooSet.has(`${normName}::${moo}`)) {
      continue;
    }

    let reason = 'no_account';
    if (activeNormNameSet.has(normName)) {
      reason = 'wrong_moo';
    } else if (inactiveByNorm.has(normName)) {
      reason = 'inactive';
    }
    staleVhvDataRows.push({
      name: rawName.trim() || rawName,
      moo,
      reason,
    });
  }

  // Category C: Active VHVs missing from vhv_data
  const missingFromVhvData = [];
  for (const u of activeVhvs) {
    const normName = normalizeVhvName(u.display_name);
    if (!normName) continue;
    const missingMoos = parseMooList(u.moo).filter(
      (m) => !vhvDataNormMooSet.has(`${normName}::${m}`)
    );
    if (missingMoos.length > 0) {
      missingFromVhvData.push({
        id: u.id,
        username: u.username,
        display_name: u.display_name,
        moo: u.moo || '',
        missingMoos,
      });
    }
  }

  const orphanNameCount = orphanPopulationNames.length;
  const orphanHouseCount = orphanPopulationNames.reduce((acc, x) => acc + x.houseCount, 0);
  const staleDropdownCount = staleVhvDataRows.length;
  const missingDropdownCount = missingFromVhvData.reduce(
    (acc, x) => acc + x.missingMoos.length,
    0
  );

  return {
    orphanPopulationNames,
    staleVhvDataRows,
    missingFromVhvData,
    summary: {
      orphanNameCount,
      orphanHouseCount,
      staleDropdownCount,
      missingDropdownCount,
      totalIssues: orphanNameCount + staleDropdownCount + missingDropdownCount,
    },
  };
}
