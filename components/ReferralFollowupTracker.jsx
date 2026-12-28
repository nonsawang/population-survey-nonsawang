'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  buildReferralTrackerCsv,
  FIT_CONFIRM_OUTCOMES,
  formatThaiShortDateBE,
  HEP_CONFIRM_OUTCOMES,
  REFERRAL_STAGE_MAP,
  REFERRAL_STAGES,
} from '@/lib/screening-referral.mjs';
import ModalShell from './survey/ModalShell';
import ScreeningReferralModal from './ScreeningReferralModal';

const PAGE_SIZE = 25;

export default function ReferralFollowupTracker({ user }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Filters
  const [typeFilter, setTypeFilter] = useState('all');
  const [stageFilter, setStageFilter] = useState('all');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [mooFilter, setMooFilter] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const [appliedQ, setAppliedQ] = useState('');
  const [page, setPage] = useState(1);

  // Modals
  const [editingRow, setEditingRow] = useState(null);
  const [editForm, setEditForm] = useState({});
  const [savingEdit, setSavingEdit] = useState(false);
  const [busyReferKey, setBusyReferKey] = useState('');
  const [referralRow, setReferralRow] = useState(null);

  const canMutate = user && ['admin', 'staff'].includes(user.role);

  useEffect(() => {
    const t = setTimeout(() => {
      setAppliedQ(searchQ);
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [searchQ]);

  const loadTracker = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        action: 'tracker',
        type: typeFilter,
        stage: stageFilter,
      });
      if (overdueOnly) qs.set('overdueOnly', '1');
      if (mooFilter) qs.set('moo', mooFilter);
      if (appliedQ.trim()) qs.set('q', appliedQ.trim());

      const res = await fetch(`/api/screening-referral?${qs.toString()}`, {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || 'โหลดทะเบียนติดตามส่งต่อไม่สำเร็จ');
      }
      setData(json);
    } catch (err) {
      setError(err?.message || 'โหลดทะเบียนติดตามส่งต่อไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, [typeFilter, stageFilter, overdueOnly, mooFilter, appliedQ]);

  useEffect(() => {
    loadTracker();
  }, [loadTracker]);

  const summary = data?.summary || {
    total: 0,
    fitCount: 0,
    hepCount: 0,
    detected: 0,
    slipIssued: 0,
    appointed: 0,
    confirmed: 0,
    treated: 0,
    declined: 0,
    overdueCount: 0,
    overdue14: 0,
    overdue30: 0,
    missedAppt: 0,
  };
  const items = useMemo(() => data?.items || [], [data]);
  const villages = data?.villages || [];

  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageItems = items.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const openEdit = (row) => {
    setEditingRow(row);
    setEditForm({
      stage: row.stage || 'detected',
      appointmentDate: row.appointmentDate || '',
      patientPhone: row.patientPhone || '',
      confirmDate: row.confirmDate || '',
      confirmOutcome: row.confirmOutcome || 'pending',
      treatmentNote: row.treatmentNote || '',
    });
  };

  const saveFollowup = async () => {
    if (!editingRow || savingEdit) return;
    setSavingEdit(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/screening-referral', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_followup',
          personId: editingRow.personId,
          type: editingRow.type,
          ...editForm,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || 'บันทึกผลการติดตามไม่สำเร็จ');
      }
      setNotice(`อัปเดตผลติดตามส่งต่อของ ${editingRow.fullname} เรียบร้อยแล้ว`);
      setEditingRow(null);
      await loadTracker();
    } catch (err) {
      setError(err?.message || 'บันทึกผลการติดตามไม่สำเร็จ');
    } finally {
      setSavingEdit(false);
    }
  };

  const submitHosxpReferout = async (row, action) => {
    if (!canMutate || busyReferKey) return;
    setBusyReferKey(row.key);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/screening-referral', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          personId: row.personId,
          type: row.type,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || 'ส่งคำสั่ง referout ไม่สำเร็จ');
      }
      setNotice(
        action === 'approve_hosxp_referout'
          ? `อนุมัติส่ง referout ของ ${row.fullname} เข้าคิว LAN เรียบร้อยแล้ว`
          : `ยกเลิกคิว referout ของ ${row.fullname} แล้ว`
      );
      await loadTracker();
    } catch (err) {
      setError(err?.message || 'ส่งคำสั่ง referout ไม่สำเร็จ');
    } finally {
      setBusyReferKey('');
    }
  };

  const exportCsv = () => {
    if (!items.length) return;
    const csv = buildReferralTrackerCsv(items);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `referral-followup-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const outcomeOptions =
    editingRow?.type === 'HEP' ? HEP_CONFIRM_OUTCOMES : FIT_CONFIRM_OUTCOMES;

  return (
    <div className="card shadow-sm border" style={{ borderRadius: 16, borderColor: '#e2e8f0' }}>
      <div
        className="card-header text-white py-2 px-3 d-flex justify-content-between align-items-center flex-wrap gap-2"
        style={{ background: '#991b1b', borderRadius: '15px 15px 0 0' }}
      >
        <div>
          <h6 className="mb-0 fw-bold">
            📋 ทะเบียนติดตามเคสส่งต่อและผลตรวจยืนยัน (FIT Test Positive / ไวรัสตับอักเสบบี-ซี)
          </h6>
          <small className="opacity-75">
            ติดตามตั้งแต่พบผลผิดปกติ → ออกใบนัด A4 → ตรวจยืนยัน รพ.ร้อยเอ็ด (Colonoscopy / Viral Load) → เข้าสู่การรักษา
          </small>
        </div>
        <div className="d-flex gap-2 flex-wrap">
          <button
            type="button"
            className="btn btn-sm btn-light fw-bold rounded-pill px-3"
            disabled={loading || !items.length}
            onClick={exportCsv}
          >
            📥 Export CSV ({items.length})
          </button>
          <button
            type="button"
            className="btn btn-sm btn-outline-light fw-bold rounded-pill px-3"
            disabled={loading}
            onClick={loadTracker}
          >
            {loading ? 'กำลังโหลด…' : '🔄 รีเฟรช'}
          </button>
        </div>
      </div>

      <div className="card-body p-3">
        {error && <div className="alert alert-danger small py-2 mb-3" role="alert">{error}</div>}
        {notice && <div className="alert alert-success small py-2 mb-3" role="status">{notice}</div>}

        {/* 6 Clickable KPI Summary Cards */}
        <div className="row g-2 mb-3">
          {[
            {
              key: 'all',
              label: 'เคสผิดปกติทั้งหมด',
              val: summary.total,
              sub: `FIT ${summary.fitCount} | B/C ${summary.hepCount}`,
              color: '#0f172a',
              onClick: () => { setStageFilter('all'); setOverdueOnly(false); setPage(1); },
              active: stageFilter === 'all' && !overdueOnly,
            },
            {
              key: 'overdue',
              label: '⚠️ ค้างติดตาม (>14 วัน/เลยนัด)',
              val: summary.overdueCount,
              sub: `>30วัน ${summary.overdue30} | เลยนัด ${summary.missedAppt}`,
              color: '#dc2626',
              onClick: () => { setOverdueOnly((v) => !v); setStageFilter('all'); setPage(1); },
              active: overdueOnly,
            },
            {
              key: 'detected',
              label: 'รอออกใบนัด',
              val: summary.detected,
              sub: 'ยังไม่เคยพิมพ์ใบส่งตัว',
              color: '#b91c1c',
              onClick: () => { setStageFilter('detected'); setOverdueOnly(false); setPage(1); },
              active: stageFilter === 'detected' && !overdueOnly,
            },
            {
              key: 'in_progress',
              label: 'ออกใบนัด / รอผล รพ.',
              val: summary.slipIssued + summary.appointed,
              sub: `ออกใบ ${summary.slipIssued} | นัดแล้ว ${summary.appointed}`,
              color: '#d97706',
              onClick: () => { setStageFilter('in_progress'); setOverdueOnly(false); setPage(1); },
              active: stageFilter === 'in_progress' && !overdueOnly,
            },
            {
              key: 'confirmed',
              label: 'ตรวจยืนยันแล้ว',
              val: summary.confirmed,
              sub: 'ทราบผลส่องกล้อง/VL',
              color: '#2563eb',
              onClick: () => { setStageFilter('confirmed'); setOverdueOnly(false); setPage(1); },
              active: stageFilter === 'confirmed' && !overdueOnly,
            },
            {
              key: 'treated',
              label: 'เข้าสู่การรักษา / ปิดเคส',
              val: summary.treated,
              sub: `ปฏิเสธ ${summary.declined}`,
              color: '#16a34a',
              onClick: () => { setStageFilter('treated'); setOverdueOnly(false); setPage(1); },
              active: stageFilter === 'treated' && !overdueOnly,
            },
          ].map((c) => (
            <div className="col-6 col-md-4 col-lg-2" key={c.key}>
              <button
                type="button"
                onClick={c.onClick}
                className="w-100 text-start btn p-2 h-100 bg-white border shadow-sm"
                style={{
                  borderRadius: 12,
                  borderLeft: `4px solid ${c.color}`,
                  outline: c.active ? `2px solid ${c.color}` : 'none',
                }}
              >
                <div className="small text-muted" style={{ fontSize: '.72rem' }}>{c.label}</div>
                <div className="h5 fw-bold mb-0" style={{ color: c.color }}>{c.val}</div>
                <div className="text-muted" style={{ fontSize: '.68rem' }}>{c.sub}</div>
              </button>
            </div>
          ))}
        </div>

        {/* Filter Bar */}
        <div className="row g-2 mb-3 align-items-end">
          <div className="col-6 col-md-2">
            <label className="form-label small fw-bold mb-1">ประเภท</label>
            <select
              className="form-select form-select-sm"
              value={typeFilter}
              onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }}
            >
              <option value="all">ทั้งหมด</option>
              <option value="FIT">FIT Test</option>
              <option value="HEP">HBV/HCV</option>
            </select>
          </div>
          <div className="col-6 col-md-3">
            <label className="form-label small fw-bold mb-1">สถานะติดตาม</label>
            <select
              className="form-select form-select-sm"
              value={stageFilter}
              onChange={(e) => { setStageFilter(e.target.value); setPage(1); }}
            >
              <option value="all">ทุกสถานะ</option>
              <option value="in_progress">ออกใบนัดแล้ว / รอนัด รพ.</option>
              {REFERRAL_STAGES.map((st) => (
                <option key={st.key} value={st.key}>{st.label}</option>
              ))}
            </select>
          </div>
          <div className="col-6 col-md-2">
            <label className="form-label small fw-bold mb-1">หมู่บ้าน</label>
            <select
              className="form-select form-select-sm"
              value={mooFilter}
              onChange={(e) => { setMooFilter(e.target.value); setPage(1); }}
            >
              <option value="">ทุกหมู่</option>
              {villages.map((m) => (
                <option key={m} value={m}>หมู่ {m}</option>
              ))}
            </select>
          </div>
          <div className="col-6 col-md-3">
            <label className="form-label small fw-bold mb-1">ค้นหา</label>
            <input
              type="search"
              className="form-control form-control-sm"
              placeholder="ชื่อ / บ้าน / อสม. / เลขอ้างอิง"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
            />
          </div>
          <div className="col-12 col-md-2">
            <label className="d-flex align-items-center gap-2 small fw-semibold" style={{ cursor: 'pointer', minHeight: 31 }}>
              <input
                type="checkbox"
                className="form-check-input mt-0"
                checked={overdueOnly}
                onChange={(e) => { setOverdueOnly(e.target.checked); setPage(1); }}
              />
              <span>⚠️ เฉพาะค้างติดตาม</span>
            </label>
          </div>
        </div>

        {/* Table */}
        {loading ? (
          <div className="text-center py-4 text-muted" role="status">
            <span className="spinner-border spinner-border-sm me-2" /> กำลังโหลดทะเบียนติดตามส่งต่อ…
          </div>
        ) : pageItems.length === 0 ? (
          <div className="border rounded-3 p-4 text-center text-muted small">
            ไม่พบเคสผลคัดกรองผิดปกติตามเงื่อนไขที่เลือก
          </div>
        ) : (
          <div className="table-responsive">
            <table className="table table-hover align-middle small mb-0">
              <thead className="table-light">
                <tr>
                  <th>บุคคล / อสม. ประจำบ้าน</th>
                  <th>ผลคัดกรอง / วันค้าง</th>
                  <th>สถานะส่งต่อ / ผลยืนยัน</th>
                  <th className="text-end" style={{ minWidth: 165 }}>จัดการ</th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map((row) => {
                  const stageMeta = REFERRAL_STAGE_MAP[row.stage] || REFERRAL_STAGE_MAP.detected;
                  const ov = row.overdue || { level: 'none', label: '', daysSinceScreen: null };
                  return (
                    <tr key={row.key}>
                      <td>
                        <div className="fw-bold text-dark">
                          {row.fullname}{' '}
                          {row.age !== null && (
                            <span className="fw-normal text-muted">({row.age} ปี)</span>
                          )}
                        </div>
                        <div className="text-muted">
                          บ้าน {row.house || '-'} ม.{row.moo || '-'} • {row.maskedCid}
                        </div>
                        <div className="d-flex flex-wrap gap-1 mt-1">
                          <span className="badge bg-info-subtle text-info-emphasis border border-info-subtle" style={{ fontSize: '.68rem' }}>
                            อสม. {row.vhv}
                          </span>
                          {row.chronic && row.chronic !== '-' && (
                            <span className="badge bg-light text-dark border" style={{ fontSize: '.68rem' }}>
                              โรค: {row.chronic}
                            </span>
                          )}
                        </div>
                      </td>

                      <td>
                        <div className="d-flex flex-wrap gap-1 align-items-center">
                          <span className={`badge ${row.type === 'FIT' ? 'bg-warning text-dark' : 'bg-info text-dark'}`}>
                            {row.type === 'FIT' ? 'FIT' : 'HBV/HCV'}
                          </span>
                          <span className="badge bg-danger">{row.resultSummary}</span>
                        </div>
                        <div className="text-muted mt-1" style={{ fontSize: '.74rem' }}>
                          ตรวจ: {row.screenDate ? formatThaiShortDateBE(row.screenDate, { thaiDigits: false }) : '-'}
                          {ov.daysSinceScreen !== null ? ` (${ov.daysSinceScreen} วัน)` : ''}
                        </div>
                        {ov.level !== 'none' && (
                          <div className="mt-1">
                            <span
                              className={`badge ${
                                ov.level === 'critical'
                                  ? 'bg-danger text-white'
                                  : ov.level === 'missed_appt'
                                  ? 'bg-dark text-white'
                                  : 'bg-warning-subtle text-warning-emphasis border border-warning'
                              }`}
                              style={{ fontSize: '.68rem' }}
                            >
                              ⚠️ {ov.label}
                            </span>
                          </div>
                        )}
                      </td>

                      <td>
                        <div>
                          <span className={`badge border ${stageMeta.badgeCls}`}>{stageMeta.label}</span>
                        </div>
                        {row.refNo && (
                          <div className="text-muted mt-1" style={{ fontSize: '.72rem' }}>
                            อ้างอิง: <code>{row.refNo}</code>
                          </div>
                        )}
                        {row.appointmentDate && (
                          <div className="text-primary fw-semibold" style={{ fontSize: '.74rem' }}>
                            นัด รพ.: {formatThaiShortDateBE(row.appointmentDate, { thaiDigits: false })}
                          </div>
                        )}
                        {row.confirmOutcome && row.confirmOutcome !== 'pending' && (
                          <div className="text-success fw-semibold" style={{ fontSize: '.74rem' }}>
                            ผลยืนยัน: {row.confirmOutcomeLabel}
                            {row.confirmDate ? ` (${formatThaiShortDateBE(row.confirmDate, { thaiDigits: false })})` : ''}
                          </div>
                        )}
                        {row.treatmentNote && (
                          <div className="text-muted" style={{ fontSize: '.72rem' }}>
                            {row.treatmentNote}
                          </div>
                        )}
                        {row.hosxpRefer?.status === 'synced' && (
                          <div className="mt-1">
                            <span className="badge bg-success-subtle text-success border border-success-subtle" style={{ fontSize: '.68rem' }}>
                              ✔️ ลง referout แล้ว (เลข #{row.hosxpRefer.referNumber || row.hosxpRefer.referoutId})
                            </span>
                          </div>
                        )}
                        {row.hosxpRefer?.status === 'approved' && (
                          <div className="mt-1">
                            <span className="badge bg-primary-subtle text-primary border border-primary-subtle" style={{ fontSize: '.68rem' }}>
                              🚀 รอ LAN เขียน referout
                            </span>
                          </div>
                        )}
                        {row.hosxpRefer?.status === 'failed' && (
                          <div className="text-danger mt-1" style={{ fontSize: '.7rem' }}>
                            ⚠️ ส่ง referout ไม่สำเร็จ: {row.hosxpRefer.error || row.hosxpRefer.code}
                          </div>
                        )}
                      </td>

                      <td className="text-end">
                        <div className="d-inline-flex flex-column gap-1">
                          {canMutate && (
                            <>
                              <button
                                type="button"
                                className="btn btn-sm btn-primary rounded-pill fw-semibold"
                                onClick={() => openEdit(row)}
                              >
                                📝 อัปเดตผลติดตาม
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-danger rounded-pill fw-semibold"
                                onClick={() => setReferralRow(row)}
                              >
                                📄 ออกใบนัด A4
                              </button>
                              {row.hosxpRefer?.status === 'approved' ? (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-secondary rounded-pill"
                                  disabled={busyReferKey === row.key}
                                  onClick={() => submitHosxpReferout(row, 'cancel_hosxp_referout')}
                                >
                                  ↩ ยกเลิกคิว referout
                                </button>
                              ) : row.hosxpRefer?.status !== 'synced' ? (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-success rounded-pill fw-semibold"
                                  disabled={
                                    busyReferKey === row.key ||
                                    Boolean(row.isUnlinkedTemp ?? (row.personId.startsWith('P-') && !row.linkedHn))
                                  }
                                  title={
                                    Boolean(row.isUnlinkedTemp ?? (row.personId.startsWith('P-') && !row.linkedHn))
                                      ? 'ต้องขึ้นทะเบียนและออก HN ใน HOSxP ก่อน'
                                      : 'อนุมัติให้เครื่อง LAN เขียนตาราง referout (43 แฟ้ม REFER_HISTORY)'
                                  }
                                  onClick={() => submitHosxpReferout(row, 'approve_hosxp_referout')}
                                >
                                  {busyReferKey === row.key ? 'กำลังส่ง…' : '🚀 ส่งเข้า HOSxP (referout)'}
                                </button>
                              ) : null}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <div className="d-flex justify-content-between align-items-center mt-3">
            <button
              type="button"
              className="btn btn-sm btn-outline-primary rounded-pill px-3"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              ← ก่อนหน้า
            </button>
            <span className="small text-muted">
              หน้า {currentPage} / {totalPages} (รวม {items.length} คน)
            </span>
            <button
              type="button"
              className="btn btn-sm btn-outline-primary rounded-pill px-3"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              ถัดไป →
            </button>
          </div>
        )}

        <details className="mt-3 border rounded-3 bg-light px-3 py-2 small">
          <summary className="fw-bold text-primary" style={{ cursor: 'pointer' }}>
            💻 ระยะที่ 3: เชื่อมลงตาราง referout ของ HOSxP (43 แฟ้ม REFER_HISTORY)
          </summary>
          <div className="mt-2 text-dark">
            <p className="mb-2 text-muted">
              เมื่อกด <strong>🚀 ส่งเข้า HOSxP (referout)</strong> ตัวรันอัตโนมัติบนเครื่อง LAN จะผูกใบส่งตัวเข้ากับ VN ของ Visit FIT/HBV-HCV ไปยัง <strong>10708 โรงพยาบาลร้อยเอ็ด</strong> (ใช้ <code>rfrcs=1</code>, <code>refer_cause=2</code>, <code>update_moph_phr=Y</code>) โดยต้องติดตั้งตาราง <code>survey_referout_import_ledger</code> ใน HOSxP ก่อนครั้งแรก
            </p>
            <div className="mb-1 fw-semibold">ตรวจ Catalog, Serial และ Ledger (Read-Only Preflight):</div>
            <pre className="bg-white border rounded p-2 mb-0" style={{ fontSize: '.75rem' }}>
              node scripts/hosxp-referout-preflight.cjs
            </pre>
          </div>
        </details>
      </div>

      {/* Follow-up Edit Modal */}
      {editingRow && (
        <ModalShell
          title={`อัปเดตผลติดตามส่งต่อ: ${editingRow.fullname}`}
          icon="fa-clipboard-check"
          onClose={() => { if (!savingEdit) setEditingRow(null); }}
          scrollable
          footer={
            <>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={savingEdit}
                onClick={() => setEditingRow(null)}
              >
                ยกเลิก
              </button>
              <button
                type="button"
                className="btn btn-primary fw-bold px-3"
                disabled={savingEdit}
                onClick={saveFollowup}
              >
                {savingEdit ? 'กำลังบันทึก…' : '💾 บันทึกผลการติดตาม'}
              </button>
            </>
          }
        >
          <div className="row g-2 small">
            <div className="col-12">
              <div className="p-2 rounded border bg-light mb-1">
                <strong>{editingRow.type === 'FIT' ? 'FIT Test' : 'HBV/HCV'}:</strong>{' '}
                <span className="text-danger fw-bold">{editingRow.resultSummary}</span> • บ้าน {editingRow.house || '-'} ม.{editingRow.moo || '-'} • อสม. {editingRow.vhv}
              </div>
            </div>
            <div className="col-12">
              <label className="form-label fw-bold mb-1">สถานะการติดตาม</label>
              <select
                className="form-select form-select-sm"
                value={editForm.stage || 'detected'}
                onChange={(e) => setEditForm((p) => ({ ...p, stage: e.target.value }))}
              >
                {REFERRAL_STAGES.map((st) => (
                  <option key={st.key} value={st.key}>{st.label}</option>
                ))}
              </select>
            </div>
            <div className="col-6">
              <label className="form-label fw-bold mb-1">วันนัด รพ.ร้อยเอ็ด</label>
              <input
                type="date"
                className="form-control form-control-sm"
                value={editForm.appointmentDate || ''}
                onChange={(e) => setEditForm((p) => ({ ...p, appointmentDate: e.target.value }))}
              />
            </div>
            <div className="col-6">
              <label className="form-label fw-bold mb-1">เบอร์โทรผู้ป่วย</label>
              <input
                className="form-control form-control-sm"
                placeholder="เช่น 096-xxxxxxx"
                value={editForm.patientPhone || ''}
                onChange={(e) => setEditForm((p) => ({ ...p, patientPhone: e.target.value }))}
              />
            </div>
            <div className="col-6">
              <label className="form-label fw-bold mb-1">วันที่ตรวจยืนยันจริง</label>
              <input
                type="date"
                className="form-control form-control-sm"
                value={editForm.confirmDate || ''}
                onChange={(e) => setEditForm((p) => ({ ...p, confirmDate: e.target.value }))}
              />
            </div>
            <div className="col-6">
              <label className="form-label fw-bold mb-1">
                {editingRow.type === 'HEP' ? 'ผลตรวจยืนยัน (Viral Load)' : 'ผลส่องกล้อง (Colonoscopy)'}
              </label>
              <select
                className="form-select form-select-sm"
                value={editForm.confirmOutcome || 'pending'}
                onChange={(e) => setEditForm((p) => ({ ...p, confirmOutcome: e.target.value }))}
              >
                {outcomeOptions.map((o) => (
                  <option key={o.key} value={o.key}>{o.label}</option>
                ))}
              </select>
            </div>
            <div className="col-12">
              <label className="form-label fw-bold mb-1">หมายเหตุ / แผนการรักษาต่อเนื่อง</label>
              <textarea
                rows={3}
                className="form-control form-control-sm"
                placeholder={
                  editingRow.type === 'HEP'
                    ? 'เช่น ได้คิวเจาะ HBV DNA วันที่..., เริ่มยาต้านไวรัสแล้ว'
                    : 'เช่น ส่องกล้องตัด Polyp 1 ก้อน นัดติดตามซ้ำ 3 ปี'
                }
                value={editForm.treatmentNote || ''}
                onChange={(e) => setEditForm((p) => ({ ...p, treatmentNote: e.target.value }))}
              />
            </div>
          </div>
        </ModalShell>
      )}

      {/* A4 Slip Re-issue Modal */}
      {referralRow && (
        <ScreeningReferralModal
          type={referralRow.type}
          person={{
            personId: referralRow.personId,
            fullname: referralRow.fullname,
            age: referralRow.age,
            house: referralRow.house,
            moo: referralRow.moo,
            chronic: referralRow.chronic,
            screenDate: referralRow.screenDate,
            hbvResult: referralRow.hbvResult,
            hcvResult: referralRow.hcvResult,
          }}
          onClose={() => setReferralRow(null)}
          onIssued={() => loadTracker()}
        />
      )}
    </div>
  );
}
