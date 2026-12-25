// Bounded automatic LAN reconcile cycle for approved New Person Registration records.
const { fetchApprovedCandidates, runImport } = require('./hosxp-new-person-import.cjs');

async function reconcile({
  source,
  config,
  held = new Set(),
  limit = 5,
  fetchCandidatesFn = fetchApprovedCandidates,
  runImportFn = runImport,
} = {}) {
  const maxItems = Math.min(10, Math.max(1, Number(limit) || 5));
  const { candidates = [] } = await fetchCandidatesFn(source, { limit: maxItems });
  const heldSet = held instanceof Set ? held : new Set(Array.isArray(held) ? held : []);

  const eligible = candidates
    .filter((c) => c?.personId && !heldSet.has(c.personId))
    .slice(0, maxItems);

  if (eligible.length === 0) {
    return { new_person_imported: 0, new_person_conflicts: 0 };
  }

  let new_person_imported = 0;
  let new_person_conflicts = 0;
  let new_person_errors = 0;

  for (const c of eligible) {
    try {
      const res = await runImportFn(
        { ...config, HOSXP_IMPORT_ENABLED: 'true' },
        ['--person=' + c.personId, '--write', '--confirm-new-person-write']
      );
      if (res?.mode === 'blocked') {
        return {
          new_person_imported,
          new_person_conflicts,
          ...(new_person_errors ? { new_person_errors } : {}),
          new_person_blocked: res.reason || 'BLOCKED',
        };
      }
      new_person_imported += Number(res?.importedCount || 0);
      new_person_conflicts += Number(res?.conflictCount || 0);
    } catch {
      new_person_errors += 1;
    }
  }

  return {
    new_person_imported,
    new_person_conflicts,
    ...(new_person_errors ? { new_person_errors } : {}),
  };
}

module.exports = { reconcile };
