'use client';
import { useCallback, useEffect, useState } from 'react';
import {
  buildDentalQueueCsv,
  DENTAL_CARE_TYPES,
  DENTAL_GUM_MAP,
} from '@/lib/dental-screening.mjs';
import { VALID_MOOS } from '@/lib/utils';

const STATUS_META = {
  draft: { cls: 'bg-secondary-subtle text-secondary-emphasis border-secondary-subtle', label: 'รอตรวจอนุมัติ' },
  approved: { cls: 'bg-primary text-white border-primary', label: 'อนุมัติรอ LAN ส่ง' },
  synced: { cls: 'bg-success-subtle text-success border-success-subtle', label: 'ส่งเข้า HOSxP แล้ว' },
  failed: { cls: 'bg-danger-subtle text-danger border-danger', label: 'ส่งไม่สำเร็จ / ตรวจแก้' },
};

import {
  bangkokTodayIso,
  isTodayFilterActive,
  toggleTodayDateRange,
} from '@/lib/queue-quick-filters.mjs';

export default function DentalScreeningHosxpQueue({ user, onQueueMutated }) {
  const [tableReady, setTableReady] = useState(true);
  const [counts, setCounts] = useState({ total: 0, draft: 0, approved: 0, synced: 0, failed: 0, tempPersonBlocked: 0 });
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const [statusFilter, setStatusFilter] = useState('all');
  const [mooFilter, setMooFilter] = useState('');
  const [ageGroup, setAgeGroup] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const [selectedIds, setSelectedIds] = useState(() => new Set());

  const canMutate = user && ['admin', 'staff'].includes(user.role);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        action: 'queue',
        status: statusFilter,
        ageGroup,
      });
      if (mooFilter) qs.set('moo', mooFilter);
      if (dateFrom) qs.set('dateFrom', dateFrom);
      if (dateTo) qs.set('dateTo', dateTo);
      if (searchQ.trim()) qs.set('q', searchQ.trim());

      const res = await fetch(`/api/dental-screening?${qs.toString()}`, {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'โหลดคิวตรวจฟันไม่สำเร็จ');
      }
      setTableReady(json.tableReady !== false);
      setCounts(json.counts || { total: 0, draft: 0, approved: 0, synced: 0, failed: 0, tempPersonBlocked: 0 });
      setItems(Array.isArray(json.items) ? json.items : []);
      setSelectedIds(new Set());
    } catch (err) {
      setError(err?.message || 'โหลดคิวตรวจฟันไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, mooFilter, ageGroup, dateFrom, dateTo, searchQ]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const selectableItems = items.filter((it) => !it.isTempPerson && it.hosxp_sync_status !== 'synced');

  const toggleAll = (checked) => {
    if (!checked) {
      setSelectedIds(new Set());
      return;
    }
    setSelectedIds(new Set(selectableItems.map((it) => it.id)));
  };

  const toggleOne = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const approveIds = async (ids) => {
    if (!canMutate || !ids.length || busy) return;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const res = await fetch('/api/dental-screening', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'batch_approve', ids }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json.error || 'อนุมัติส่ง LAN ไม่สำเร็จ');
      setNotice(`🚀 อนุมัติส่ง LAN เรียบร้อย ${json.approvedCount} รายการ — ตัวเชื่อม LAN จะนำเข้า dental_care / dtmain / pp_special / person_screen อัตโนมัติ`);
      await loadQueue();
      onQueueMutated?.();
    } catch (err) {
      setError(err?.message || 'อนุมัติไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const cancelApprove = async (id) => {
    if (!canMutate || !id || busy) return;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const res = await fetch('/api/dental-screening', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel_approve', id }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json.error || 'ยกเลิกคิวไม่สำเร็จ');
      setNotice('↩️ คืนสถานะเป็นฉบับร่างแล้ว สามารถกลับไปแก้ไขผังฟันและอนุมัติใหม่ได้');
      await loadQueue();
      onQueueMutated?.();
    } catch (err) {
      setError(err?.message || 'ยกเลิกคิวไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = () => {
    const csv = buildDentalQueueCsv(items);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dental-queue-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section className="fade-in">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h2 className="h4 fw-bold mb-1">🦷 คิวตรวจคัดกรองตรวจฟันก่อนส่ง HOSxP</h2>
          <p className="text-muted small mb-0">
            ตรวจสอบผลผังฟัน DMFT / dmft / เหงือก S1–S6 แล้วอนุมัติให้ตัวเชื่อม LAN เขียนเข้า{' '}
            <code>dental_care</code> + <code>dtmain</code> + <code>pp_special</code> +{' '}
            <code>person_screen</code> (3 ปี / 12 ปี) พร้อม Ledger กันซ้ำ
          </p>
        </div>
        <div className="d-flex gap-2">
          <a href="/dental" className="btn btn-sm btn-outline-success fw-bold">
            + ไปหน้าตรวจฟัน (/dental)
          </a>
          <button
            type="button"
            className="btn btn-sm btn-outline-secondary"
            disabled={items.length === 0}
            onClick={exportCsv}
          >
            Export CSV
          </button>
          <button
            type="button"
            className="btn btn-sm btn-outline-primary"
            disabled={loading}
            onClick={loadQueue}
          >
            🔄 รีเฟรช
          </button>
        </div>
      </div>

      {!tableReady && (
        <div className="alert alert-warning small" role="alert">
          ⚠️ ยังไม่ได้ติดตั้งตาราง <code>dental_screenings</code> — กรุณารัน{' '}
          <code>migrations/20261221_dental_screenings.sql</code> ใน Supabase SQL Editor ก่อนครับ
        </div>
      )}

      {/* Status summary cards */}
      <div className="row g-2 mb-3 text-center">
        {[
          { key: 'all', label: 'ทั้งหมด', val: counts.total, color: '#334155' },
          { key: 'draft', label: 'รอตรวจอนุมัติ', val: counts.draft, color: '#64748b' },
          { key: 'approved', label: 'อนุมัติรอ LAN ส่ง', val: counts.approved, color: '#2563eb' },
          { key: 'synced', label: 'ส่งเข้า HOSxP แล้ว', val: counts.synced, color: '#059669' },
          { key: 'failed', label: 'ติดขัด/ต้องตรวจ', val: counts.failed, color: '#dc2626' },
        ].map((card) => (
          <div className="col-6 col-md" key={card.key}>
            <button
              type="button"
              onClick={() => setStatusFilter(card.key)}
              className={`card w-100 p-2 border shadow-sm ${
                statusFilter === card.key ? 'border-primary border-2' : ''
              }`}
              style={{ borderRadius: 12, borderLeft: `4px solid ${card.color}` }}
            >
              <div className="h5 fw-bold mb-0" style={{ color: card.color }}>
                {card.val}
              </div>
              <small className="text-muted">{card.label}</small>
            </button>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="card border-0 shadow-sm p-3 mb-3" style={{ borderRadius: 14 }}>
        <div className="row g-2">
          <div className="col-12 col-md-4">
            <input
              type="search"
              className="form-control form-control-sm"
              placeholder="ค้นหาชื่อ บ้านเลขที่ หรือ person_id..."
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
            />
          </div>
          <div className="col-6 col-md-2">
            <select
              className="form-select form-select-sm"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="all">ทุกสถานะ</option>
              <option value="draft">รอตรวจอนุมัติ</option>
              <option value="approved">อนุมัติรอ LAN ส่ง</option>
              <option value="synced">ส่งเข้า HOSxP แล้ว</option>
              <option value="failed">ติดขัด/ต้องตรวจ</option>
            </select>
          </div>
          <div className="col-6 col-md-2">
            <select
              className="form-select form-select-sm"
              value={ageGroup}
              onChange={(e) => setAgeGroup(e.target.value)}
            >
              <option value="all">ทุกกลุ่มวัย</option>
              <option value="0-5">0–5 ปี</option>
              <option value="6-12">6–12 ปี</option>
              <option value="13-59">13–59 ปี</option>
              <option value="60+">60+ ปี</option>
            </select>
          </div>
          <div className="col-6 col-md-2">
            <select
              className="form-select form-select-sm"
              value={mooFilter}
              onChange={(e) => setMooFilter(e.target.value)}
            >
              <option value="">ทุกหมู่</option>
              {VALID_MOOS.map((m) => (
                <option key={m} value={m}>
                  หมู่ {m}
                </option>
              ))}
            </select>
          </div>
          <div className="col-6 col-md-2">
            <input
              type="date"
              className="form-control form-control-sm"
              title="ตั้งแต่วันที่"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
            />
          </div>
        </div>
        <div className="d-flex align-items-center gap-2 flex-wrap mt-2 pt-2 border-top">
          {(() => {
            const todayIso = bangkokTodayIso();
            const isToday = isTodayFilterActive(dateFrom, dateTo, todayIso);
            return (
              <>
                <button
                  type="button"
                  className={`btn btn-sm rounded-pill px-3 ${isToday ? 'btn-primary fw-bold' : 'btn-outline-primary'}`}
                  onClick={() => {
                    const next = toggleTodayDateRange(dateFrom, dateTo, todayIso);
                    setDateFrom(next.dateFrom);
                    setDateTo(next.dateTo);
                  }}
                >
                  📅 วันนี้
                </button>
                <button
                  type="button"
                  className={`btn btn-sm rounded-pill px-3 ${statusFilter === 'draft' ? 'btn-warning fw-bold' : 'btn-outline-secondary'}`}
                  onClick={() => setStatusFilter((s) => (s === 'draft' ? 'all' : 'draft'))}
                >
                  ⏳ รออนุมัติ ({counts.draft || 0})
                </button>
                {counts.failed > 0 && (
                  <button
                    type="button"
                    className={`btn btn-sm rounded-pill px-3 ${statusFilter === 'failed' ? 'btn-danger fw-bold' : 'btn-outline-danger'}`}
                    onClick={() => setStatusFilter((s) => (s === 'failed' ? 'all' : 'failed'))}
                  >
                    ⚠️ มีปัญหา ({counts.failed})
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary rounded-pill px-3"
                  onClick={() => {
                    setStatusFilter('all');
                    setAgeGroup('all');
                    setMooFilter('');
                    setDateFrom('');
                    setDateTo('');
                    setSearchQ('');
                  }}
                >
                  ล้างตัวกรอง
                </button>
              </>
            );
          })()}
        </div>
      </div>

      {notice && (
        <div className="alert alert-success small fw-semibold" role="status">
          {notice}
        </div>
      )}
      {error && (
        <div className="alert alert-danger small fw-semibold" role="alert">
          {error}
        </div>
      )}

      {/* Batch Action Bar */}
      {canMutate && selectedIds.size > 0 && (
        <div className="alert alert-primary d-flex flex-wrap justify-content-between align-items-center gap-2 py-2">
          <span className="fw-semibold">เลือกแล้ว {selectedIds.size} รายการ</span>
          <button
            type="button"
            className="btn btn-sm btn-primary fw-bold"
            disabled={busy}
            onClick={() => approveIds([...selectedIds])}
          >
            🚀 อนุมัติส่ง LAN ที่เลือก ({selectedIds.size} รายการ)
          </button>
        </div>
      )}

      {/* Queue List */}
      {loading ? (
        <div className="text-center py-4 text-muted">
          <span className="spinner-border spinner-border-sm me-2" /> กำลังโหลดคิวตรวจฟัน…
        </div>
      ) : items.length === 0 ? (
        <div className="card border-0 shadow-sm p-4 text-center text-muted" style={{ borderRadius: 14 }}>
          ไม่พบรายการตรวจฟันตามตัวกรองที่เลือก
        </div>
      ) : (
        <div className="card border-0 shadow-sm" style={{ borderRadius: 14 }}>
          <div className="table-responsive">
            <table className="table table-hover align-middle mb-0 small">
              <thead className="table-light">
                <tr>
                  <th style={{ width: 34 }}>
                    <input
                      type="checkbox"
                      className="form-check-input"
                      disabled={selectableItems.length === 0}
                      checked={
                        selectableItems.length > 0 &&
                        selectableItems.every((it) => selectedIds.has(it.id))
                      }
                      onChange={(e) => toggleAll(e.target.checked)}
                    />
                  </th>
                  <th>ผู้รับบริการ / วันที่</th>
                  <th>ผลตรวจฟัน</th>
                  <th>รหัสส่ง HOSxP</th>
                  <th>สถานะ</th>
                  <th className="text-end" style={{ minWidth: 145 }}>จัดการ</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const s = item.summary || {};
                  const careLabel =
                    DENTAL_CARE_TYPES.find((t) => t.id === Number(item.dental_care_type_id))?.name ||
                    '-';
                  const stMeta = STATUS_META[item.hosxp_sync_status] || STATUS_META.draft;
                  const canSelect = !item.isTempPerson && item.hosxp_sync_status !== 'synced';
                  return (
                    <tr key={item.id}>
                      <td>
                        <input
                          type="checkbox"
                          className="form-check-input"
                          disabled={!canSelect}
                          checked={selectedIds.has(item.id)}
                          onChange={() => toggleOne(item.id)}
                        />
                      </td>
                      <td>
                        <div className="fw-bold text-dark">{item.name}</div>
                        <div className="text-muted">
                          อายุ {item.age ?? '-'} ปี • บ้าน {item.house || '-'} ม.{item.moo || '-'} •{' '}
                          {item.screen_date}
                        </div>
                        <div className="d-flex flex-wrap gap-1 mt-1">
                          <span className="badge bg-light text-dark border">{careLabel}</span>
                          {item.hasPersonScreenAge && (
                            <span className="badge bg-info-subtle text-info-emphasis border border-info-subtle">
                              บัญชี 1: เด็ก {item.age} ปี
                            </span>
                          )}
                          {item.linkedHn && (
                            <span className="badge bg-success-subtle text-success border border-success-subtle">
                              🔗 ผูก HN: {item.linkedHn}
                            </span>
                          )}
                          {item.isTempPerson && (
                            <span className="badge bg-danger-subtle text-danger border border-danger-subtle">
                              รหัสชั่วคราว P-... (ต้องรวมรหัสก่อน)
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div>
                          ฟันแท้ <strong>{s.pteeth ?? 0}</strong> ซี่ • DMFT:{' '}
                          <strong>{s.dmftTotal ?? 0}</strong>
                          {(Number(item.age) <= 12 || Number(s.dmftDeciduousTotal) > 0) && (
                            <>
                              {' '}
                              • dmft: <strong>{s.dmftDeciduousTotal ?? 0}</strong>
                            </>
                          )}
                        </div>
                        <div className="text-muted">
                          เหงือก: {DENTAL_GUM_MAP[Number(s.gumResult)]?.short || 'ปกติ'} • คู่สบ:{' '}
                          {s.totalOcclusion ?? 0} คู่
                        </div>
                      </td>
                      <td>
                        <div className="d-flex flex-wrap gap-1">
                          <span className="badge bg-success-subtle text-success border border-success-subtle">
                            dental_care
                          </span>
                          {(item.dtmain_codes || []).map((c) => (
                            <span key={c} className="badge bg-primary-subtle text-primary border border-primary-subtle">
                              dtmain:{c}
                            </span>
                          ))}
                          {(item.icd10_codes || []).map((c) => (
                            <span key={c} className="badge bg-dark-subtle text-dark border">
                              {c}
                            </span>
                          ))}
                          {(item.pp_special_codes || []).map((c) => (
                            <span key={c} className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle">
                              PP:{c}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td>
                        <span className={`badge border ${stMeta.cls}`}>{stMeta.label}</span>
                        {item.hosxp_vn && (
                          <div className="text-success fw-semibold mt-1">VN: {item.hosxp_vn}</div>
                        )}
                        {item.hosxp_error && (
                          <div className="text-danger mt-1">{item.hosxp_error}</div>
                        )}
                      </td>
                      <td className="text-end">
                        <div className="d-flex flex-column gap-1 align-items-end">
                          {canMutate && canSelect && item.hosxp_sync_status !== 'approved' && (
                            <button
                              type="button"
                              className="btn btn-sm btn-primary fw-semibold"
                              style={{ whiteSpace: 'nowrap' }}
                              disabled={busy}
                              onClick={() => approveIds([item.id])}
                            >
                              🚀 อนุมัติส่ง LAN
                            </button>
                          )}
                          {canMutate &&
                            ['approved', 'failed'].includes(item.hosxp_sync_status) && (
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-secondary"
                                style={{ whiteSpace: 'nowrap' }}
                                disabled={busy}
                                onClick={() => cancelApprove(item.id)}
                              >
                                ↩️ ยกเลิกคิว
                              </button>
                            )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Setup info */}
      <div className="alert alert-light border small mt-3 mb-0">
        <strong>การติดตั้งตัวเชื่อม LAN (ทำครั้งเดียว):</strong> รัน DDL ใน{' '}
        <code>scripts/hosxp-dental-ledger.sql</code> ใน HOSxP จากนั้นตรวจความพร้อมด้วย{' '}
        <code>node scripts/hosxp-dental-preflight.cjs</code> (อ่านอย่างเดียว)
      </div>
    </section>
  );
}
