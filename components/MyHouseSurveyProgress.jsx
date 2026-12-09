'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import GuidedTour from '@/components/GuidedTour';
import { GUIDED_TOURS } from '@/lib/guided-tour-config.mjs';
import {
  loadSurveyProgress,
  surveyHouses,
  surveyLink,
  summarizeSurveyMembers,
} from '@/lib/survey-progress.mjs';

const VALID_RELATIONS = new Set([
  'เจ้าบ้าน',
  'ผู้อาศัย',
  'บิดา/มารดา',
  'เขย/สะใภ้',
  'บุตร/หลาน',
  'เช่าอาศัย',
  'อื่นๆ',
]);

function computeFallbackMissing(p) {
  const missing = [];
  if (!VALID_RELATIONS.has(String(p.relation || '').trim())) {
    missing.push('สถานะในบ้าน');
  }
  const ch = String(p.chronic || '').trim();
  if (!ch || ['-', 'ไม่ระบุ', 'ยังไม่ระบุ'].includes(ch)) {
    missing.push('โรคประจำตัว');
  }
  if (
    !['0', '1', '2', '3', '4'].includes(String(p.residency_type || '').trim()) ||
    Number(p.status_model_version) !== 1
  ) {
    missing.push('การอยู่อาศัย');
  }
  if (![1, 2, 3, 9].includes(Number(p.person_discharge_id))) {
    missing.push('สถานะบุคคล');
  }
  return missing;
}

async function loadFallbackFromPopulation(user) {
  const moos = String(user?.moo || '')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  const vhvName = String(user?.displayName || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!moos.length || !vhvName) return [];

  const collected = [];
  let afterId = null;
  for (;;) {
    let q = supabase
      .from('population')
      .select(
        'person_id,moo,house,vhv,title,fname,lname,latitude,longitude,relation,chronic,residency_type,person_discharge_id,status_model_version'
      )
      .in('moo', moos)
      .order('person_id', { ascending: true })
      .limit(1000);
    if (afterId) q = q.gt('person_id', afterId);
    const { data, error } = await q;
    if (error) throw new Error('โหลดรายชื่อบ้านไม่สำเร็จ กรุณากดโหลดใหม่อีกครั้ง');
    const batch = data || [];
    for (const r of batch) {
      const rowVhv = String(r.vhv || '')
        .trim()
        .replace(/\s+/g, ' ');
      if (rowVhv !== vhvName) continue;
      const missing = computeFallbackMissing(r);
      collected.push({
        ...r,
        missing,
        status: missing.length === 0 ? 'complete' : 'partial',
      });
    }
    if (batch.length < 1000) break;
    afterId = batch[batch.length - 1]?.person_id;
    if (!afterId) break;
  }
  return collected;
}

export default function MyHouseSurveyProgress({ user, refreshKey }) {
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [filter, setFilter] = useState('pending');
  const [searchHouse, setSearchHouse] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    let active = true;
    setBusy(true);
    setError('');
    loadSurveyProgress(supabase)
      .then((data) => {
        if (active) setRows(data);
      })
      .catch(async (e) => {
        // หากยังไม่ได้ติดตั้ง migration ยืนยันสำรวจ ให้ดึงข้อมูลจากตาราง population อัตโนมัติโดยไม่โชว์ Error เทคนิคให้ อสม. ตกใจ
        if (String(e?.message || '').includes('20261113_survey_confirmation.sql') && user) {
          try {
            const fallbackRows = await loadFallbackFromPopulation(user);
            if (active) setRows(fallbackRows);
            return;
          } catch (fallbackErr) {
            if (active) setError(fallbackErr.message);
            return;
          }
        }
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [refreshKey, retry, user]);

  const houses = useMemo(() => surveyHouses(rows), [rows]);

  const houseCounts = useMemo(() => {
    const total = houses.length;
    const pending = houses.filter((h) => h.pending > 0).length;
    const complete = total - pending;
    const pct = total > 0 ? Math.round((complete / total) * 100) : 0;
    return { total, pending, complete, pct };
  }, [houses]);

  const totals = useMemo(() => {
    const allMembers = houses.flatMap((h) => h.members);
    return summarizeSurveyMembers(allMembers);
  }, [houses]);

  const matchHouseFilter = (h, key) => {
    if (key === 'all') return true;
    if (key === 'pending') return h.pending > 0;
    if (key === 'complete') return h.pending === 0;
    return h.status === key;
  };

  const visible = useMemo(() => {
    const q = searchHouse.trim().toLowerCase();
    return houses.filter((h) => {
      if (!matchHouseFilter(h, filter)) return false;
      if (!q) return true;
      return String(h.house || '').toLowerCase().includes(q);
    });
  }, [houses, filter, searchHouse]);

  const pages = Math.max(1, Math.ceil(visible.length / 20));
  const current = Math.min(page, pages);

  return (
    <section className="my-1">
      {busy ? (
        <div className="card border shadow-sm p-4 text-center bg-white" style={{ borderRadius: 16 }}>
          <div role="status" className="py-3">
            <span className="spinner-border text-primary me-2" />
            <span className="fw-bold" style={{ fontSize: '1.02rem' }}>
              กำลังโหลดรายชื่อบ้านที่คุณรับผิดชอบ…
            </span>
          </div>
        </div>
      ) : error ? (
        <div role="alert" className="alert alert-warning p-3" style={{ borderRadius: 14 }}>
          <div className="fw-bold mb-2">{error}</div>
          <button
            type="button"
            className="btn btn-primary rounded-pill px-4 fw-bold"
            onClick={() => setRetry((v) => v + 1)}
          >
            🔄 กดโหลดใหม่อีกครั้ง
          </button>
        </div>
      ) : (
        <>
          {/* 1. หัวหน้า /my-houses แบบกะทัดรัด 1 บล็อก เห็นการ์ดบ้านทันที */}
          <div
            data-tour="my-houses-summary"
            className="card bg-white mb-3"
            style={{
              borderRadius: 16,
              border: '1px solid #e2e8f0',
              boxShadow: '0 1px 3px rgba(15, 23, 42, 0.05)',
            }}
          >
            <div className="card-body p-3 d-flex flex-column gap-2">
              <div className="d-flex justify-content-between align-items-center gap-2 flex-wrap">
                <span className="fw-bold text-dark" style={{ fontSize: '1rem' }}>
                  บ้านของฉัน ({houseCounts.total} หลัง)
                </span>
                <div className="d-flex align-items-center gap-2">
                  <GuidedTour
                    tourId="my-houses"
                    steps={GUIDED_TOURS['my-houses']}
                    enabled={user?.role === 'vhv' && !busy}
                  />
                  <span className="fw-bold" style={{ fontSize: '.86rem', color: '#047857' }}>
                    เสร็จ {houseCounts.complete}/{houseCounts.total} ({houseCounts.pct}%)
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-light border px-2"
                    style={{ minHeight: 34, borderRadius: 10 }}
                    disabled={busy}
                    aria-label="โหลดข้อมูลใหม่"
                    title="โหลดข้อมูลใหม่"
                    onClick={() => setRetry((v) => v + 1)}
                  >
                    <i className="fa-solid fa-rotate" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* หลอดความคืบหน้าบางคลีน */}
              <div
                className="progress"
                style={{ height: 8, borderRadius: 999, background: '#f1f5f9' }}
                role="progressbar"
                aria-label="ความคืบหน้าการสำรวจบ้าน"
                aria-valuenow={houseCounts.pct}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className="progress-bar"
                  style={{ width: `${houseCounts.pct}%`, background: '#059669' }}
                />
              </div>

              <details className="small">
                <summary className="text-muted" style={{ cursor: 'pointer', fontSize: '.82rem' }}>
                  ดูยอดสรุปรายคน ({totals.total} คน — ครบ {totals.done} • ค้าง {totals.pending})
                </summary>
                <div className="row g-2 mt-1">
                  <div className="col-6 col-sm-3">
                    <div className="p-2 rounded-3 bg-light border">
                      <div className="text-success fw-bold" style={{ fontSize: '.8rem' }}>ยืนยันครบ</div>
                      <div className="fw-bold">{totals.done} คน</div>
                    </div>
                  </div>
                  <div className="col-6 col-sm-3">
                    <div className="p-2 rounded-3 bg-light border">
                      <div className="text-secondary fw-bold" style={{ fontSize: '.8rem' }}>ยังไม่เริ่ม</div>
                      <div className="fw-bold">{totals.notStarted} คน</div>
                    </div>
                  </div>
                  <div className="col-6 col-sm-3">
                    <div className="p-2 rounded-3 bg-light border">
                      <div className="text-primary fw-bold" style={{ fontSize: '.8rem' }}>รอกดยืนยัน</div>
                      <div className="fw-bold">{totals.awaitingConfirm} คน</div>
                    </div>
                  </div>
                  <div className="col-6 col-sm-3">
                    <div className="p-2 rounded-3 bg-light border">
                      <div className="text-warning-emphasis fw-bold" style={{ fontSize: '.8rem' }}>ข้อมูลไม่ครบ</div>
                      <div className="fw-bold">{totals.incomplete} คน</div>
                    </div>
                  </div>
                </div>
              </details>

              {/* ช่องพิมพ์เลขที่บ้าน */}
              <div className="input-group">
                <span
                  className="input-group-text bg-light border-end-0 text-muted"
                  style={{ borderRadius: '12px 0 0 12px' }}
                >
                  <i className="fa-solid fa-magnifying-glass" aria-hidden="true" />
                </span>
                <input
                  id="quick-house-search"
                  type="search"
                  inputMode="tel"
                  aria-label="ค้นหาเลขที่บ้าน"
                  className="form-control fw-semibold bg-light border-start-0"
                  style={{
                    minHeight: 46,
                    fontSize: '1rem',
                    borderRadius: searchHouse ? 0 : '0 12px 12px 0',
                  }}
                  placeholder="ค้นหาเลขที่บ้าน เช่น 24/1..."
                  value={searchHouse}
                  onChange={(e) => {
                    setSearchHouse(e.target.value);
                    setPage(1);
                  }}
                />
                {searchHouse && (
                  <button
                    type="button"
                    className="btn btn-outline-secondary fw-bold px-3"
                    style={{ minHeight: 46, borderRadius: '0 12px 12px 0' }}
                    onClick={() => {
                      setSearchHouse('');
                      setPage(1);
                    }}
                  >
                    ล้าง
                  </button>
                )}
              </div>

              {/* ตัวกรองแบบ Segmented 3 แท็บ */}
              <div
                className="d-grid gap-1 p-1 rounded-3"
                role="group"
                aria-label="ตัวกรองบ้าน"
                style={{
                  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                  background: '#f1f5f9',
                }}
              >
                {[
                  { key: 'pending', label: 'ค้าง', count: houseCounts.pending, color: '#b45309' },
                  { key: 'complete', label: 'เสร็จ', count: houseCounts.complete, color: '#047857' },
                  { key: 'all', label: 'ทั้งหมด', count: houseCounts.total, color: '#1d4ed8' },
                ].map((item) => {
                  const active = filter === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      data-tour={item.key === 'pending' ? 'my-houses-pending' : undefined}
                      aria-pressed={active}
                      onClick={() => {
                        setFilter(item.key);
                        setPage(1);
                      }}
                      className={`btn btn-sm fw-bold border-0 ${
                        active ? 'bg-white shadow-sm' : 'bg-transparent text-secondary'
                      }`}
                      style={{
                        minHeight: 38,
                        borderRadius: 9,
                        fontSize: '.86rem',
                        color: active ? item.color : undefined,
                      }}
                    >
                      {item.label} ({item.count})
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 2. รายการการ์ดบ้านพื้นขาวคลีน แตะเข้าบ้านได้ทั้งใบ */}
          {!visible.length ? (
            <div
              className="card bg-white p-4 text-center"
              style={{ borderRadius: 16, border: '1px solid #e2e8f0' }}
            >
              <div className="fs-2 mb-2">{filter === 'pending' && houseCounts.total > 0 ? '🎉' : '🏡'}</div>
              <div className="fw-bold text-dark" style={{ fontSize: '1rem' }}>
                {filter === 'pending' && houseCounts.total > 0 && !searchHouse
                  ? 'สำรวจบ้านครบทุกหลังแล้ว'
                  : 'ไม่พบบ้านเลขที่ตรงกับตัวกรอง'}
              </div>
              {filter === 'pending' && houseCounts.complete > 0 && (
                <button
                  type="button"
                  className="btn btn-outline-primary rounded-pill px-4 fw-bold mt-3 align-self-center"
                  style={{ minHeight: 44 }}
                  onClick={() => setFilter('all')}
                >
                  ดูบ้านทั้งหมด ({houseCounts.total} หลัง)
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="d-flex flex-column gap-2 mb-3">
                {visible.slice((current - 1) * 20, current * 20).map((h, idx) => {
                  const pendingMembers = h.members.filter((p) => p.status !== 'complete');
                  const firstPendingId = pendingMembers[0]?.person_id;
                  const targetUrl = surveyLink(h.moo, h.house, firstPendingId);
                  const canOpen = Boolean(h.house && h.house !== '-');

                  const pendingNames = pendingMembers
                    .slice(0, 3)
                    .map((p) => `${p.title || ''}${p.fname || ''}`.trim())
                    .filter(Boolean);

                  const cardBody = (
                    <div className="d-flex align-items-center justify-content-between gap-2 p-3">
                      <div style={{ minWidth: 0, flex: '1 1 auto' }}>
                        <div className="d-flex align-items-baseline gap-2 flex-wrap">
                          <span className="fw-bold text-dark" style={{ fontSize: '1.06rem' }}>
                            บ้านเลขที่ <span className="text-primary">{h.house || 'ไม่ระบุ'}</span>
                          </span>
                          <span className="text-muted" style={{ fontSize: '.82rem' }}>
                            หมู่ {h.moo} • {h.members.length} คน
                          </span>
                        </div>
                        <div className="d-flex align-items-center gap-2 flex-wrap mt-1" style={{ fontSize: '.82rem' }}>
                          <span
                            className="fw-semibold"
                            style={{ color: h.pending > 0 ? '#b45309' : '#047857' }}
                          >
                            {h.pending > 0
                              ? `เหลือ ${h.pending}/${h.members.length} คน`
                              : `ครบทุกคนแล้ว (${h.members.length} คน)`}
                          </span>
                          <span className="text-muted">•</span>
                          <span style={{ color: h.pinned ? '#047857' : '#e11d48', fontWeight: h.pinned ? 500 : 600 }}>
                            {h.pinned ? 'มีพิกัดแล้ว' : 'ยังไม่ปักหมุด'}
                          </span>
                        </div>
                        {pendingNames.length > 0 && (
                          <div
                            className="text-muted text-truncate mt-1"
                            style={{ fontSize: '.8rem' }}
                          >
                            รอตรวจ: {pendingNames.join(', ')}
                            {pendingMembers.length > 3 && ` +อีก ${pendingMembers.length - 3}`}
                          </div>
                        )}
                        {!canOpen && (
                          <div className="text-danger small mt-1">
                            กรุณาแจ้งเจ้าหน้าที่ให้ระบุบ้านเลขที่ก่อน
                          </div>
                        )}
                      </div>

                      {canOpen && (
                        <span
                          className={`btn btn-sm fw-bold px-3 ${
                            h.pending > 0 ? 'btn-primary text-white' : 'btn-outline-success'
                          }`}
                          style={{
                            borderRadius: 12,
                            minHeight: 40,
                            display: 'inline-flex',
                            alignItems: 'center',
                            flexShrink: 0,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {h.pending > 0 ? 'เข้าสำรวจ ›' : 'เปิดดู ›'}
                        </span>
                      )}
                    </div>
                  );

                  const cardStyle = {
                    borderRadius: 14,
                    background: '#ffffff',
                    border: '1px solid #e2e8f0',
                    borderLeft: h.pending > 0 ? '4px solid #f59e0b' : '4px solid #16a34a',
                    boxShadow: '0 1px 3px rgba(15, 23, 42, 0.05)',
                  };

                  return canOpen ? (
                    <Link
                      key={h.key}
                      href={targetUrl}
                      data-tour={idx === 0 ? 'my-houses-card' : undefined}
                      className="text-decoration-none d-block"
                      style={cardStyle}
                    >
                      {cardBody}
                    </Link>
                  ) : (
                    <article
                      key={h.key}
                      data-tour={idx === 0 ? 'my-houses-card' : undefined}
                      style={cardStyle}
                    >
                      {cardBody}
                    </article>
                  );
                })}
              </div>

              {/* ปุ่มเปลี่ยนหน้า */}
              {pages > 1 && (
                <div className="d-flex justify-content-between align-items-center bg-white p-2 rounded-3 shadow-sm border">
                  <button
                    type="button"
                    className="btn btn-outline-primary fw-bold px-3"
                    style={{ minHeight: 44, borderRadius: 12 }}
                    disabled={current === 1}
                    onClick={() => setPage(current - 1)}
                  >
                    ‹ หน้าก่อน
                  </button>
                  <span className="fw-bold text-dark" style={{ fontSize: '.94rem' }}>
                    หน้า {current} / {pages}
                  </span>
                  <button
                    type="button"
                    className="btn btn-outline-primary fw-bold px-3"
                    style={{ minHeight: 44, borderRadius: 12 }}
                    disabled={current === pages}
                    onClick={() => setPage(current + 1)}
                  >
                    หน้าถัดไป ›
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
