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
