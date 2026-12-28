export async function loadIdentityLinksMap(url, key, personIds = []) {
  const map = new Map();
  const tempIds = [
    ...new Set(
      (Array.isArray(personIds) ? personIds : [])
        .map((id) => String(id || '').trim())
        .filter((id) => id.startsWith('P-'))
    ),
  ];
  if (tempIds.length === 0 || !url || !key) return map;

  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  for (let i = 0; i < tempIds.length; i += 200) {
    const chunk = tempIds.slice(i, i + 200);
    const inList = chunk.map((id) => `"${id.replace(/"/g, '')}"`).join(',');
    try {
      const res = await fetch(
        `${url}/rest/v1/person_identity_links?person_id=in.(${encodeURIComponent(inList)})&select=person_id,hn,hosxp_person_id,cid,verified_at`,
        {
          headers,
          cache: 'no-store',
          signal: AbortSignal.timeout(10000),
        }
      );
      if (!res.ok) break;
      const rows = await res.json().catch(() => []);
      if (Array.isArray(rows)) {
        for (const row of rows) {
          if (row?.person_id) map.set(String(row.person_id).trim(), row);
        }
      }
    } catch {
      // Gracefully fall back if table is missing or unreachable.
      break;
    }
  }
  return map;
}

export function isUnlinkedTempPerson(personId, linksMap) {
  const pid = String(personId || '').trim();
  return pid.startsWith('P-') && !(linksMap instanceof Map && linksMap.has(pid));
}
