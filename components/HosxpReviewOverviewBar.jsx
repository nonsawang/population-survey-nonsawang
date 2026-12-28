'use client';
import { useState } from 'react';

export default function HosxpReviewOverviewBar({ overview, loading, activeSection, onRefresh }) {
  const [collapsed, setCollapsed] = useState(false);
  const queues = overview?.queues || [];
  const totals = overview?.totals || {
    actionable: 0,
    failed: 0,
    queued: 0,
    overdueReferrals: 0,
    loadedCount: 0,
    totalSources: queues.length,
  };
  const allLoaded = totals.totalSources > 0 && totals.loadedCount >= totals.totalSources;

  return (
    <section className="hosxp-overview-bar mb-3" aria-label="สรุปคิวค้างรวมทุกบริการ">
      <div className="hosxp-overview-head">
        <div className="d-flex flex-wrap align-items-center gap-2">
          <strong className="hosxp-overview-title">📊 สรุปคิวค้างรวมทุกบริการ</strong>
          {totals.loadedCount === 0 && loading ? (
            <span className="badge bg-light text-secondary border">กำลังตรวจสอบคิว...</span>
          ) : totals.actionable > 0 ? (
            <span className="badge bg-primary">ต้องจัดการ {totals.actionable}</span>
          ) : allLoaded ? (
            <span className="badge bg-success-subtle text-success border border-success-subtle">
              ไม่มีงานค้างทั้งหมด ✓
            </span>
          ) : null}
          {totals.failed > 0 && (
            <span className="badge bg-danger">ต้องตรวจสอบ/เกินกำหนด {totals.failed}</span>
          )}
          {totals.queued > 0 && (
            <span className="badge bg-info-subtle text-info-emphasis border border-info-subtle">
              รอ LAN ส่ง {totals.queued}
            </span>
          )}
        </div>
        <div className="d-flex align-items-center gap-2">
          <button
            type="button"
            className="btn btn-sm btn-outline-primary rounded-pill px-3"
            disabled={loading}
            onClick={onRefresh}
          >
            {loading ? 'กำลังอัปเดต…' : '🔄 อัปเดตยอดคิว'}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-light border rounded-pill px-3"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((v) => !v)}
          >
            {collapsed ? 'แสดง' : 'ซ่อน'}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="hosxp-overview-grid mt-2">
          {queues.map((q) => {
            const isActive = activeSection === q.id;
            const cls = [
              'hosxp-overview-tile',
              isActive ? 'is-active' : '',
              q.loaded && q.failed > 0
                ? 'is-danger'
                : q.loaded && q.badgeCount > 0
                ? 'is-pending'
                : '',
            ]
              .filter(Boolean)
              .join(' ');
            return (
              <a
                key={q.id}
                href={'#' + q.id}
                className={cls}
                style={{ '--tile-accent': q.accent }}
                aria-current={isActive ? 'page' : undefined}
              >
                <div className="hosxp-overview-tile-top">
                  <span className="hosxp-overview-tile-label">
                    <span aria-hidden="true">{q.icon}</span> {q.shortLabel}
                  </span>
                  <strong
                    className={
                      'hosxp-overview-tile-count' +
                      (q.loaded && q.failed > 0
                        ? ' text-danger'
                        : q.loaded && q.badgeCount > 0
                        ? ' text-primary'
                        : ' text-muted')
                    }
                  >
                    {q.loaded ? q.badgeCount : '…'}
                  </strong>
                </div>
                <div className="hosxp-overview-tile-sub">{q.sublabel}</div>
              </a>
            );
          })}
        </div>
      )}
    </section>
  );
}
