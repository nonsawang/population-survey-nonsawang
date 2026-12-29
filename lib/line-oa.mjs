// Pure browser-safe helpers for LINE Official Account (Messaging API) group push.

export const LINE_GROUP_REGISTRY_ACTION = 'LINE_GROUP_REGISTRY';
export const LINE_GROUP_PUSH_ACTION = 'LINE_GROUP_PUSH_SENT';
export const LINE_MAX_TEXT_LEN = 4800;

export function isValidLineGroupId(id) {
  return /^[CR][0-9a-f]{32}$/i.test(String(id || '').trim());
}

export function sanitizeLinePushText(text) {
  const cleaned = String(text ?? '')
    .replace(/\b\d{13}\b/g, '[ปกปิดเลขบัตร]')
    .trim();
  if (cleaned.length <= LINE_MAX_TEXT_LEN) return cleaned;
  return `${cleaned.slice(0, LINE_MAX_TEXT_LEN - 1)}…`;
}

export function isGroupRegisterCommand(text) {
  const clean = String(text || '').trim().toLowerCase();
  if (!clean) return false;
  return (
    clean === '/ผูกกลุ่ม' ||
    clean === '/groupid' ||
    clean === 'รหัสกลุ่ม' ||
    clean === '/register' ||
    clean.startsWith('/ผูกกลุ่ม ')
  );
}

function parseDetails(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function reconstructLineGroupsFromLogs(logRows = []) {
  const latestByGroupId = new Map();
  for (const row of Array.isArray(logRows) ? logRows : []) {
    const d = parseDetails(row?.details);
    if (!d) continue;
    const groupId = String(d.groupId || row?.target_id || '').trim();
    if (!isValidLineGroupId(groupId)) continue;
    if (latestByGroupId.has(groupId)) continue;
    latestByGroupId.set(groupId, {
      groupId,
      groupName: String(d.groupName || groupId).trim().slice(0, 100),
      sourceType: d.sourceType === 'room' ? 'room' : 'group',
      moo: String(d.moo || '').trim(),
      active: d.active !== false,
      updatedBy: String(d.updatedBy || row?.username || '').trim(),
      updatedAt: d.updatedAt || row?.created_at || null,
    });
  }

  const collator = new Intl.Collator('th', { numeric: true });
  return [...latestByGroupId.values()]
    .filter((g) => g.active)
    .sort((a, b) => {
      if (!a.moo && b.moo) return -1;
      if (a.moo && !b.moo) return 1;
      return collator.compare(a.moo, b.moo) || collator.compare(a.groupName, b.groupName);
    });
}

export function pickDefaultLineGroup(groups = [], targetMoo = '') {
  const list = Array.isArray(groups) ? groups : [];
  if (list.length === 0) return null;
  const moo = String(targetMoo || '').trim();
  if (moo) {
    const exact = list.find((g) => String(g.moo || '').trim() === moo);
    if (exact) return exact;
  }
  const globalGroup = list.find((g) => !String(g.moo || '').trim());
  if (globalGroup) return globalGroup;
  return list[0];
}
