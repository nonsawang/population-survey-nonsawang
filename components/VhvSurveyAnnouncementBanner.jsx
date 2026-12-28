'use client';
import { useEffect, useState } from 'react';
import {
  computeDaysRemaining,
  formatThaiDate,
} from '@/lib/survey-notify.mjs';

export default function VhvSurveyAnnouncementBanner({ user, refreshKey = 0 }) {
  const [announcement, setAnnouncement] = useState(null);

  useEffect(() => {
    if (!user) return undefined;
    let active = true;
    fetch('/api/survey-announcement', {
      cache: 'no-store',
      credentials: 'same-origin',
    })
      .then((res) => res.json().catch(() => null))
      .then((json) => {
        if (active && json?.ok && json.announcement?.active) {
          setAnnouncement(json.announcement);
        } else if (active) {
          setAnnouncement(null);
        }
      })
      .catch(() => {
        // Silent fail-safe so /my-houses keeps working even if banner read fails.
      });
    return () => {
      active = false;
    };
  }, [user, refreshKey]);

  if (!announcement?.active) return null;

  const daysLeft = computeDaysRemaining(announcement.deadlineDate);
  const countdownText =
    daysLeft === null
      ? ''
      : daysLeft > 0
      ? `⏳ เหลืออีก ${daysLeft} วัน`
      : daysLeft === 0
      ? '📅 วันสุดท้ายวันนี้'
      : `⚠️ เลยกำหนด ${Math.abs(daysLeft)} วัน`;

  const badgeTone =
    daysLeft !== null && daysLeft < 0
      ? 'bg-danger text-white'
      : daysLeft !== null && daysLeft <= 3
      ? 'bg-warning text-dark'
      : 'bg-primary text-white';

  return (
    <section
      className="card border-primary shadow-sm mb-3"
      style={{
        borderRadius: 16,
        background: 'linear-gradient(135deg, #eff6ff 0%, #f0f9ff 100%)',
        borderWidth: 1.5,
      }}
      role="status"
      aria-label="ประกาศรอบเป้าหมายการสำรวจ"
    >
      <div className="card-body p-3">
        <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-1">
          <div className="fw-bold text-primary" style={{ fontSize: '1rem' }}>
            📢 {announcement.title}
          </div>
          <div className="d-flex flex-wrap gap-1">
            {announcement.targetPct > 0 && (
              <span className="badge bg-success rounded-pill px-2 py-1">
                🎯 เป้าหมาย {announcement.targetPct}%
              </span>
            )}
            {countdownText && (
              <span className={`badge rounded-pill px-2 py-1 ${badgeTone}`}>
                {countdownText}
              </span>
            )}
          </div>
        </div>
        {announcement.message && (
          <p className="small text-dark mb-1" style={{ whiteSpace: 'pre-line' }}>
            {announcement.message}
          </p>
        )}
        <div className="small text-muted">
          {announcement.deadlineDate && (
            <span>กำหนดส่งรอบ: <strong>{formatThaiDate(announcement.deadlineDate)}</strong></span>
          )}
          {announcement.updatedBy && (
            <span>{announcement.deadlineDate ? ' • ' : ''}แจ้งโดย {announcement.updatedBy}</span>
          )}
        </div>
      </div>
    </section>
  );
}
