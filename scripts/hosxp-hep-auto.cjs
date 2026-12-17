// Bounded automatic LAN reconcile cycle for approved HBV/HCV Screening records.
const { fetchApprovedCandidates, runImport } = require('./hosxp-hep-import.cjs');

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
    return { hep_imported: 0, hep_conflicts: 0 };
  }

  let hep_imported = 0;
  let hep_conflicts = 0;
  let hep_errors = 0;

  for (const c of eligible) {
    try {
      const res = await runImportFn(
        { ...config, HOSXP_IMPORT_ENABLED: 'true' },
        ['--person=' + c.personId, '--write', '--confirm-hep-write']
      );
      if (res?.mode === 'blocked') {
        return {
          hep_imported,
          hep_conflicts,
          ...(hep_errors ? { hep_errors } : {}),
          hep_blocked: res.reason || 'BLOCKED',
        };
      }
      hep_imported += Number(res?.importedCount || 0);
      hep_conflicts += Number(res?.conflictCount || 0);
    } catch {
      hep_errors += 1;
    }
  }

  return {
    hep_imported,
    hep_conflicts,
    ...(hep_errors ? { hep_errors } : {}),
  };
}

module.exports = { reconcile };
