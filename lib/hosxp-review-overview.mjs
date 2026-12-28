export const OVERVIEW_QUEUE_DEFS = Object.freeze([
  {
    id: 'screening-2570',
    categoryId: 'services',
    label: 'คัดกรอง 2570 (1B / DMHT)',
    shortLabel: 'คัดกรอง 2570',
    icon: '🩺',
    url: '/api/health-screening-2570/hosxp-queue?status=all',
    accent: '#2563eb',
  },
  {
    id: 'fit-queue',
    categoryId: 'services',
    label: 'คัดกรอง FIT Test',
    shortLabel: 'FIT Test',
    icon: '🧪',
    url: '/api/fit-screening?status=all',
    accent: '#0891b2',
  },
  {
    id: 'hep-queue',
    categoryId: 'services',
    label: 'คัดกรอง HBV/HCV',
    shortLabel: 'HBV/HCV',
    icon: '🧬',
    url: '/api/hep-screening?status=all',
    accent: '#7c3aed',
  },
  {
    id: 'dental-queue',
    categoryId: 'services',
    label: 'คัดกรองตรวจฟัน',
    shortLabel: 'ตรวจฟัน',
    icon: '🦷',
    url: '/api/dental-screening?action=queue&status=all',
    accent: '#0284c7',
  },
  {
    id: 'thai-med-queue',
    categoryId: 'services',
    label: 'แพทย์แผนไทยนอกพื้นที่',
    shortLabel: 'แพทย์แผนไทย',
    icon: '🌿',
    url: '/api/thai-med?action=queue&status=all',
    accent: '#0f766e',
  },
  {
    id: 'referral-tracker',
    categoryId: 'services',
    label: 'ติดตามส่งต่อ (FIT / HBV-HCV)',
    shortLabel: 'ติดตามส่งต่อ',
    icon: '🏥',
    url: '/api/screening-referral?action=tracker',
    accent: '#dc2626',
  },
  {
    id: 'new-person-queue',
    categoryId: 'population',
    label: 'ขึ้นทะเบียนคนใหม่ (ออก HN)',
    shortLabel: 'ขึ้นทะเบียนใหม่',
    icon: '🆕',
    url: '/api/hosxp-new-person?action=queue&status=all',
    accent: '#d97706',
  },
]);

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

function extractMetrics(id, payload) {
  const summary = payload?.summary || {};
  const counts = payload?.counts || {};

  switch (id) {
    case 'screening-2570': {
      const pending = num(summary.pendingSync);
      const queued = num(summary.approvedForLan);
      const failed = num(summary.lanConflict);
      const synced = num(summary.synced);
      return { pending, queued, failed, synced, overdue: 0, badgeCount: pending + failed };
    }
    case 'fit-queue': {
      const pending = num(summary.pendingAll);
      const queued = num(summary.queuedForLan);
      const failed = num(summary.invalidCid);
      const synced = num(summary.imported);
      return { pending, queued, failed, synced, overdue: 0, badgeCount: pending + failed };
    }
    case 'hep-queue': {
      const pending = num(summary.pendingSync);
      const queued = num(summary.approvedForLan);
      const failed = num(summary.lanConflict);
      const synced = num(summary.synced);
      return { pending, queued, failed, synced, overdue: 0, badgeCount: pending + failed };
    }
    case 'dental-queue': {
      const pending = num(counts.draft);
      const queued = num(counts.approved);
      const failed = num(counts.failed);
      const synced = num(counts.synced);
      return { pending, queued, failed, synced, overdue: 0, badgeCount: pending + failed };
    }
    case 'thai-med-queue': {
      const pending = num(counts.draft);
      const queued = num(counts.approved);
      const failed = num(counts.failed);
      const synced = num(counts.synced);
      return { pending, queued, failed, synced, overdue: 0, badgeCount: pending + failed };
    }
    case 'referral-tracker': {
      const pending = num(summary.detected);
      const overdue = num(summary.overdueCount);
      const queued = num(summary.slipIssued) + num(summary.appointed);
      const synced = num(summary.confirmed) + num(summary.treated);
      return {
        pending,
        queued,
        failed: overdue,
        synced,
        overdue,
        badgeCount: overdue > 0 ? overdue : pending,
      };
    }
    case 'new-person-queue': {
      const pending = num(counts.ready) + num(counts.needsFix);
      const queued = num(counts.approved);
      const failed = num(counts.failed);
      const synced = num(counts.synced);
      return { pending, queued, failed, synced, overdue: 0, badgeCount: pending + failed };
    }
    default:
      return { pending: 0, queued: 0, failed: 0, synced: 0, overdue: 0, badgeCount: 0 };
  }
}

function buildSublabel(id, loaded, metrics) {
  if (!loaded) return 'กำลังโหลด...';
  if (id === 'referral-tracker') {
    if (metrics.overdue > 0 && metrics.pending > 0) {
      return `เกินกำหนด ${metrics.overdue} • รอใบ ${metrics.pending}`;
    }
    if (metrics.overdue > 0) return `เกินกำหนด ${metrics.overdue} ราย`;
    if (metrics.pending > 0) return `รอออกใบส่งตัว ${metrics.pending}`;
    return 'ติดตามปกติ ✓';
  }
  if (metrics.failed > 0 && metrics.pending > 0) {
    return `มีปัญหา ${metrics.failed} • รออนุมัติ ${metrics.pending}`;
  }
  if (metrics.failed > 0) return `มีปัญหา ${metrics.failed} ราย`;
  if (metrics.pending > 0 && metrics.queued > 0) {
    return `รออนุมัติ ${metrics.pending} • รอ LAN ${metrics.queued}`;
  }
  if (metrics.pending > 0) return `รออนุมัติ ${metrics.pending} ราย`;
  if (metrics.queued > 0) return `รอ LAN ส่ง ${metrics.queued} ราย`;
  return 'ไม่มีคิวค้าง ✓';
}

export function buildHosxpReviewOverview(rawByTabId = {}) {
  const queues = [];
  const byTabId = {};
  const categories = {
    services: { actionable: 0, failed: 0, queued: 0, badgeTone: 'none' },
    population: { actionable: 0, failed: 0, queued: 0, badgeTone: 'none' },
    authen: { actionable: 0, failed: 0, queued: 0, badgeTone: 'none' },
    settings: { actionable: 0, failed: 0, queued: 0, badgeTone: 'none' },
  };
  const totals = {
    actionable: 0,
    failed: 0,
    queued: 0,
    overdueReferrals: 0,
    loadedCount: 0,
    totalSources: OVERVIEW_QUEUE_DEFS.length,
  };

  for (const def of OVERVIEW_QUEUE_DEFS) {
    const raw = rawByTabId && Object.hasOwn(rawByTabId, def.id) ? rawByTabId[def.id] : null;
    const loaded = Boolean(raw);
    const metrics = loaded
      ? extractMetrics(def.id, raw)
      : { pending: 0, queued: 0, failed: 0, synced: 0, overdue: 0, badgeCount: 0 };

    const badgeTone =
      metrics.failed > 0
        ? 'danger'
        : metrics.badgeCount > 0
        ? def.id === 'referral-tracker'
          ? 'warning'
          : 'primary'
        : 'none';

    const entry = {
      id: def.id,
      categoryId: def.categoryId,
      label: def.label,
      shortLabel: def.shortLabel,
      icon: def.icon,
      accent: def.accent,
      loaded,
      ...metrics,
      badgeTone,
      sublabel: buildSublabel(def.id, loaded, metrics),
    };

    queues.push(entry);
    byTabId[def.id] = entry;

    if (loaded) {
      totals.loadedCount += 1;
      totals.actionable += metrics.badgeCount;
      totals.failed += metrics.failed;
      totals.queued += metrics.queued;
      totals.overdueReferrals += metrics.overdue;

      const cat = categories[def.categoryId];
      if (cat) {
        cat.actionable += metrics.badgeCount;
        cat.failed += metrics.failed;
        cat.queued += metrics.queued;
      }
    }
  }

  for (const cat of Object.values(categories)) {
    cat.badgeTone = cat.failed > 0 ? 'danger' : cat.actionable > 0 ? 'primary' : 'none';
  }

  return { queues, byTabId, categories, totals };
}
