async function fetchIdentityLinksMap(source, personIds = []) {
  const map = new Map();
  if (!source || typeof source.from !== 'function') return map;
  const tempIds = [
    ...new Set(
      (Array.isArray(personIds) ? personIds : [])
        .map((id) => String(id || '').trim())
        .filter((id) => id.startsWith('P-'))
    ),
  ];
  if (tempIds.length === 0) return map;

  for (let i = 0; i < tempIds.length; i += 200) {
    const chunk = tempIds.slice(i, i + 200);
    const { data, error } = await source
      .from('person_identity_links')
      .select('person_id,cid,hn,hosxp_person_id')
      .in('person_id', chunk);
    if (error) {
      if (['PGRST205', '42P01'].includes(error.code)) return map;
      throw new Error('IDENTITY_LINK_UNAVAILABLE');
    }
    for (const row of data || []) {
      if (row?.person_id) map.set(String(row.person_id).trim(), row);
    }
  }
  return map;
}

function checkTempPersonLink(pid, linkedIdentity) {
  const cleanPid = String(pid || '').trim();
  if (!cleanPid) return { ok: false, status: 'TEMP_PERSON_NOT_ALLOWED' };
  if (cleanPid.startsWith('P-')) {
    const hasHn = Boolean(String(linkedIdentity?.hn || '').trim());
    const hasHosxpId = Boolean(String(linkedIdentity?.hosxp_person_id || '').trim());
    if (!hasHn || !hasHosxpId) {
      return { ok: false, status: 'TEMP_PERSON_NOT_ALLOWED' };
    }
  }
  return { ok: true };
}

function verifyLinkedIdentityMatch({ linkedIdentity, cid, hosxpPersonId = null, hn }) {
  if (!linkedIdentity) return { ok: true };
  const cleanCid = String(cid || '').replace(/\D/g, '');
  const linkCid = String(linkedIdentity.cid || '').replace(/\D/g, '');
  if (!linkCid || linkCid !== cleanCid) {
    return { ok: false, status: 'IDENTITY_LINK_CHANGED' };
  }
  if (String(linkedIdentity.hn || '').trim() !== String(hn || '').trim()) {
    return { ok: false, status: 'IDENTITY_LINK_CHANGED' };
  }
  if (
    hosxpPersonId !== null &&
    hosxpPersonId !== undefined &&
    String(linkedIdentity.hosxp_person_id || '').trim() !== String(hosxpPersonId).trim()
  ) {
    return { ok: false, status: 'IDENTITY_LINK_CHANGED' };
  }
  return { ok: true };
}

module.exports = {
  fetchIdentityLinksMap,
  checkTempPersonLink,
  verifyLinkedIdentityMatch,
};
