// Bounded automatic LAN reconcile cycle for approved Thai Traditional Medicine records.
const { fetchApprovedCandidates, runImport } = require('./hosxp-thai-med-import.cjs');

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
    return { thai_med_imported: 0, thai_med_conflicts: 0 };
  }

  let thai_med_imported = 0;
  let thai_med_conflicts = 0;
  let thai_med_errors = 0;

  for (const c of eligible) {
    try {
      const res = await runImportFn(
        { ...config, HOSXP_IMPORT_ENABLED: 'true' },
        ['--person=' + c.personId, '--write', '--confirm-thai-med-write']
      );
      if (res?.mode === 'blocked') {
        return {
          thai_med_imported,
          thai_med_conflicts,
          ...(thai_med_errors ? { thai_med_errors } : {}),
          thai_med_blocked: res.reason || 'BLOCKED',
        };
      }
      thai_med_imported += Number(res?.importedCount || 0);
      thai_med_conflicts += Number(res?.conflictCount || 0);
    } catch {
      thai_med_errors += 1;
    }
  }

  return {
    thai_med_imported,
    thai_med_conflicts,
    ...(thai_med_errors ? { thai_med_errors } : {}),
  };
}

module.exports = { reconcile };
