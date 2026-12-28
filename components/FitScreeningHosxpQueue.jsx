'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FIT_HOSXP_MAPPING,
  FIT_QUEUE_STATUS_LABELS,
  buildFitHosxpCsv,
  buildFitHosxpPrintHtml,
} from '@/lib/fit-screening-hosxp.mjs';
import { formatDateBE } from '@/lib/screening-2570-hosxp.mjs';
import ScreeningReferralModal from './ScreeningReferralModal';
import {
  bangkokTodayIso,
  isTodayFilterActive,
  toggleTodayDateRange,
} from '@/lib/queue-quick-filters.mjs';

const PAGE_SIZE = 25;

const STATUS_BADGE_MAP = {
  pending_review: 'bg-warning-subtle text-warning-emphasis border-warning-subtle',
  approved_only: 'bg-info-subtle text-info-emphasis border-info-subtle',
  queued_for_lan: 'bg-primary text-white border-primary',
  imported: 'bg-success-subtle text-success border-success-subtle',
  blocked_temp_person: 'bg-danger-subtle text-danger border-danger-subtle',
  invalid_cid: 'bg-danger-subtle text-danger border-danger',
  legacy_no_history: 'bg-secondary-subtle text-secondary-emphasis border-secondary-subtle',
};

export default function FitScreeningHosxpQueue({ user, onQueueMutated }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);

  const [statusFilter, setStatusFilter] = useState('pending');
  const [resultFilter, setResultFilter] = useState('all');
  const [mooFilter, setMooFilter] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const [appliedQ, setAppliedQ] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);

  const [selectedHistoryIds, setSelectedHistoryIds] = useState(() => new Set());
  const [busyAction, setBusyAction] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');
  const [referralItem, setReferralItem] = useState(null);

  const canMutate = user && ['admin', 'staff'].includes(user.role);

  useEffect(() => {
    const t = setTimeout(() => {
      setAppliedQ(searchQ);
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [searchQ]);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        status: statusFilter,
        result: resultFilter,
      });
      if (mooFilter) qs.set('moo', mooFilter);
      if (appliedQ.trim()) qs.set('q', appliedQ.trim());
      if (dateFrom) qs.set('dateFrom', dateFrom);
      if (dateTo) qs.set('dateTo', dateTo);

      const res = await fetch(`/api/fit-screening?${qs}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'โหลดคิวคัดกรอง FIT Test ไม่สำเร็จ');
      }
      setData(json);
      setSelectedHistoryIds(new Set());
    } catch (err) {
      setError(err.message || 'โหลดคิวคัดกรอง FIT Test ไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, resultFilter, mooFilter, appliedQ, dateFrom, dateTo]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const summary = data?.summary || {
    total: 0,
    pendingAll: 0,
    pendingReview: 0,
    approvedOnly: 0,
    queuedForLan: 0,
    imported: 0,
    closedRights: 0,
    positiveCount: 0,
    blockedTemp: 0,
    invalidCid: 0,
  };
  const items = useMemo(() => data?.items || [], [data]);
  const villages = data?.villages || [];

  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageItems = items.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const isPrepareEligible = (it) =>
    Boolean(it?.historyId) &&
    !it.isTempPerson &&
    it.hasValidCid &&
    ['pending_review', 'approved_only'].includes(it.queueStatus);

  const selectablePageItems = pageItems.filter(isPrepareEligible);
  const allPageSelected =
    selectablePageItems.length > 0 &&
    selectablePageItems.every((it) => selectedHistoryIds.has(it.historyId));

  const toggleAllVisible = () => {
    setSelectedHistoryIds((prev) => {
      const next = new Set(prev);
      if (allPageSelected) {
        for (const it of selectablePageItems) next.delete(it.historyId);
      } else {
        for (const it of selectablePageItems) next.add(it.historyId);
      }
      return next;
    });
  };

  const toggleOne = (historyId) => {
    if (!historyId) return;
    setSelectedHistoryIds((prev) => {
      const next = new Set(prev);
      if (next.has(historyId)) next.delete(historyId);
      else next.add(historyId);
      return next;
    });
  };

  const copyText = async (key, text) => {
    if (!text) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopiedKey(key);
        setTimeout(() => setCopiedKey(''), 2000);
        return;
      }
    } catch {
      // fallback below
    }
    if (typeof window !== 'undefined') {
      window.prompt('คัดลอกข้อความนี้:', text);
    }
  };

  const submitApproveAndPrepare = async (historyIds) => {
    if (!canMutate || busyAction || !historyIds.length) return;
    setBusyAction(true);
    setError('');
    try {
      const res = await fetch('/api/fit-screening', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve_and_prepare', historyIds }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || 'อนุมัติและเตรียมรายการ FIT ไม่สำเร็จ');
      }
      setNotice({
        type: json.failedCount > 0 ? 'warning' : 'success',
        text:
          json.failedCount > 0
            ? `อนุมัติและเตรียมส่ง LAN สำเร็จ ${json.succeededCount} รายการ, ไม่สำเร็จ ${json.failedCount} รายการ (${json.results?.find((r) => !r.ok)?.error || ''})`
            : `อนุมัติและเตรียมส่ง LAN HOSxP สำเร็จ ${json.succeededCount} รายการ (รอเครื่อง LAN สร้าง VN)`,
      });
      await loadQueue();
      onQueueMutated?.();
    } catch (err) {
      setNotice({ type: 'danger', text: err.message || 'อนุมัติและเตรียมรายการ FIT ไม่สำเร็จ' });
    } finally {
      setBusyAction(false);
    }
  };

  const exportCsv = () => {
    if (!items.length) return;
    const csv = buildFitHosxpCsv(items);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hosxp-fit-screening-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const printWorksheet = () => {
    if (!items.length) return;
    const w = window.open('', '_blank');
    if (!w) {
      window.alert('กรุณาอนุญาตให้เปิดหน้าต่างใหม่เพื่อพิมพ์ใบงาน');
      return;
    }
    w.opener = null;
    const filterMap = {
      pending: 'รออนุมัติ / เตรียมส่ง',
      queued_for_lan: 'เตรียมแล้ว — รอ LAN นำเข้า',
      imported: 'นำเข้า HOSxP แล้ว',
      closed_rights: 'ปิดสิทธิ์ สปสช. แล้ว',
      positive: 'ผลผิดปกติ (Positive)',
      blocked_temp_person: 'รหัสชั่วคราว P-...',
      invalid_cid: 'เลขบัตรไม่ถูกต้อง',
      all: 'ทุกรายการ',
    };
    const html = buildFitHosxpPrintHtml({
      items,
      moo: mooFilter,
      filterLabel: filterMap[statusFilter] || statusFilter,
      generatedAt: new Date(),
    });
    const d = w.document;
    d.open();
    d.write(html);
    d.close();
  };

  const summaryCards = [
    {
      key: 'pending',
      label: '⏳ รออนุมัติ / เตรียมส่ง',
      val: summary.pendingAll,
      color: '#d97706',
      sub: `ยังไม่อนุมัติ ${summary.pendingReview} | รอเตรียม ${summary.approvedOnly}`,
    },
    {
      key: 'queued_for_lan',
      label: '🚀 เตรียมแล้ว — รอ LAN',
      val: summary.queuedForLan,
      color: '#2563eb',
      sub: 'กำลังเข้าคิว 5 คน/นาที',
    },
    {
      key: 'imported',
      label: '✔️ นำเข้า HOSxP แล้ว',
      val: summary.imported,
      color: '#16a34a',
      sub: 'ออก VN + 1B006x แล้ว',
    },
    {
      key: 'closed_rights',
      label: '🔐 ปิดสิทธิ์แล้ว (Authen)',
      val: summary.closedRights,
      color: '#0d9488',
      sub: 'PG0060001 (60 บ.)',
    },
    {
      key: 'positive',
      label: '🚨 ผลผิดปกติ (Positive)',
      val: summary.positiveCount,
      color: '#dc2626',
      sub: '1B0061 • ตามส่องกล้อง',
    },
    {
      key: 'all',
      label: '📊 ทั้งหมด',
      val: summary.total,
      color: '#475569',
      sub: 'ทุกรายการ FIT Test',
    },
  ];

  return (
    <div className="card shadow-sm border" style={{ borderRadius: 16, borderColor: '#e2e8f0' }}>
      <div
        className="card-header text-white py-2 px-3 d-flex justify-content-between align-items-center flex-wrap gap-2"
        style={{ background: '#b45309', borderRadius: '15px 15px 0 0' }}
      >
        <div>
          <h6 className="mb-0 fw-bold">
            🔬 คิวตรวจ &amp; ส่งออกคัดกรองมะเร็งลำไส้ใหญ่ (FIT Test • Lab 10214 / 1B0060–1B0061)
          </h6>
          <small className="opacity-75">
            อนุมัติ เตรียมส่งเข้า HOSxP (Z121 / 3905544 / 60 บ.) และติดตามสถานะ VN / ปิดสิทธิ์ สปสช. / การเงิน
          </small>
        </div>
        <div className="d-flex gap-2 flex-wrap">
          <a
            href="/hosxp-review#referral-tracker"
            className="btn btn-sm btn-danger border border-light fw-bold rounded-pill px-3"
          >
            📋 ทะเบียนติดตามส่งต่อ
          </a>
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
            disabled={loading || !items.length}
            onClick={printWorksheet}
          >
            🖨️ พิมพ์ใบงาน (A4)
          </button>
        </div>
      </div>

      <div className="card-body p-3">
        {notice && (
          <div
            role="status"
            className={`alert alert-${notice.type || 'info'} d-flex justify-content-between align-items-center py-2 px-3 small mb-3`}
          >
            <span className="fw-semibold">{notice.text}</span>
            <button
              type="button"
              className="btn-close btn-sm"
              aria-label="ปิด"
              onClick={() => setNotice(null)}
            />
          </div>
        )}

        {/* 6 Clickable Summary Cards */}
        <div className="row g-2 mb-3">
          {summaryCards.map((c) => {
            const active = statusFilter === c.key;
            return (
              <div className="col-6 col-md-4 col-xl" key={c.key}>
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter(active ? 'all' : c.key);
                    setPage(1);
                  }}
                  className={`btn w-100 text-start p-2 px-3 rounded-3 border h-100 ${
                    active ? 'border-primary border-2 shadow-sm bg-primary-subtle' : 'bg-white'
                  }`}
                >
                  <div className="fw-bold text-dark" style={{ fontSize: '.82rem' }}>
                    {c.label}
                  </div>
                  <div className="fs-4 fw-bold my-1" style={{ color: c.color }}>
                    {Number(c.val || 0).toLocaleString('th-TH')}
                  </div>
                  <div className="text-muted" style={{ fontSize: '.71rem' }}>
                    {c.sub}
                  </div>
                </button>
              </div>
            );
          })}
        </div>

        {/* Filter Toolbar */}
        <div className="row g-2 align-items-end bg-light p-2 rounded-3 border mx-0 mb-3">
          <div className="col-12 col-md-3">
            <label className="small fw-semibold mb-1" htmlFor="qfit-search">
              ค้นหา ชื่อ / CID / บ้าน / VN / Authen
            </label>
            <input
              id="qfit-search"
              type="search"
              className="form-control form-control-sm"
              placeholder="เช่น 1B0060, สมชาย, 6912..."
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
            />
          </div>
          <div className="col-6 col-md-2">
            <label className="small fw-semibold mb-1" htmlFor="qfit-moo">
              หมู่บ้าน
            </label>
            <select
              id="qfit-moo"
              className="form-select form-select-sm"
              value={mooFilter}
              onChange={(e) => {
                setMooFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">ทุกหมู่</option>
              {villages.map((m) => (
                <option key={m} value={m}>
                  หมู่ {m}
                </option>
              ))}
            </select>
          </div>
          <div className="col-6 col-md-2">
            <label className="small fw-semibold mb-1" htmlFor="qfit-result">
              ผล FIT Test
            </label>
            <select
              id="qfit-result"
              className="form-select form-select-sm"
              value={resultFilter}
              onChange={(e) => {
                setResultFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">ทั้งหมด ({summary.total})</option>
              <option value="ปกติ">ปกติ (1B0060)</option>
              <option value="ผิดปกติ">ผิดปกติ (1B0061)</option>
            </select>
          </div>
          <div className="col-6 col-md-2">
            <label className="small fw-semibold mb-1" htmlFor="qfit-from">
              ตั้งแต่คัดกรอง
            </label>
            <input
              id="qfit-from"
              type="date"
              className="form-control form-control-sm"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="col-6 col-md-2">
            <label className="small fw-semibold mb-1" htmlFor="qfit-to">
              ถึงวันที่
            </label>
            <input
              id="qfit-to"
              type="date"
              className="form-control form-control-sm"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="col-12 col-md-1">
            <button
              type="button"
              className="btn btn-sm btn-outline-primary w-100"
              disabled={loading}
              onClick={loadQueue}
              title="รีเฟรชคิว"
            >
              🔄
            </button>
          </div>
        </div>

        {/* Quick Status Row & Batch Bar */}
        <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
          <div className="d-flex align-items-center gap-2 flex-wrap">
            {(() => {
              const todayIso = bangkokTodayIso();
              const isToday = isTodayFilterActive(dateFrom, dateTo, todayIso);
              return (
                <>
                  <button
                    type="button"
                    className={`btn btn-sm rounded-pill px-3 ${
                      isToday ? 'btn-primary fw-bold' : 'btn-outline-primary'
                    }`}
                    onClick={() => {
                      const next = toggleTodayDateRange(dateFrom, dateTo, todayIso);
                      setDateFrom(next.dateFrom);
                      setDateTo(next.dateTo);
                      setPage(1);
                    }}
                  >
                    📅 วันนี้
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm rounded-pill px-3 ${
                      statusFilter === 'pending' ? 'btn-warning fw-bold' : 'btn-outline-secondary'
                    }`}
                    onClick={() => {
                      setStatusFilter((s) => (s === 'pending' ? 'all' : 'pending'));
                      setPage(1);
                    }}
                  >
                    ⏳ รออนุมัติ ({summary.pendingAll})
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm rounded-pill px-3 ${
                      statusFilter === 'all' ? 'btn-dark fw-bold' : 'btn-outline-secondary'
                    }`}
                    onClick={() => {
                      setStatusFilter('all');
                      setPage(1);
                    }}
                  >
                    ทั้งหมด ({summary.total})
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary rounded-pill px-3"
                    onClick={() => {
                      setStatusFilter('all');
                      setResultFilter('all');
                      setMooFilter('');
                      setDateFrom('');
                      setDateTo('');
                      setSearchQ('');
                      setAppliedQ('');
                      setPage(1);
                    }}
                  >
                    ล้างตัวกรอง
                  </button>
                </>
              );
            })()}
            {summary.blockedTemp > 0 && (
              <button
                type="button"
                className={`btn btn-sm rounded-pill px-3 ${
                  statusFilter === 'blocked_temp_person' ? 'btn-danger fw-bold' : 'btn-outline-danger'
                }`}
                onClick={() => {
                  setStatusFilter('blocked_temp_person');
                  setPage(1);
                }}
              >
                🚫 รหัสชั่วคราว P-... ({summary.blockedTemp})
              </button>
            )}
            {summary.invalidCid > 0 && (
              <button
                type="button"
                className={`btn btn-sm rounded-pill px-3 ${
                  statusFilter === 'invalid_cid' ? 'btn-danger fw-bold' : 'btn-outline-danger'
                }`}
                onClick={() => {
                  setStatusFilter('invalid_cid');
                  setPage(1);
                }}
              >
                ⚠️ เลขบัตรไม่ถูกต้อง ({summary.invalidCid})
              </button>
            )}
          </div>

          {canMutate && selectedHistoryIds.size > 0 && (
            <div className="d-flex align-items-center gap-2 flex-wrap bg-success-subtle border border-success-subtle rounded-4 px-3 py-1">
              <span className="small fw-bold text-success-emphasis">
                เลือก {selectedHistoryIds.size} รายการ:
              </span>
              <button
                type="button"
                className="btn btn-sm btn-primary rounded-pill fw-bold"
                disabled={busyAction}
                onClick={() => submitApproveAndPrepare(Array.from(selectedHistoryIds))}
              >
                🚀 อนุมัติ &amp; เตรียมส่ง LAN ({selectedHistoryIds.size})
              </button>
            </div>
          )}
        </div>

        {loading ? (
          <div className="text-center py-4 text-muted">
            <span className="spinner-border spinner-border-sm me-2 text-warning" />
            กำลังโหลดคิวคัดกรอง FIT Test...
          </div>
        ) : error ? (
          <div role="alert" className="alert alert-danger py-2 px-3 small">
            ⚠️ {error}
          </div>
        ) : items.length === 0 ? (
          <div className="text-center py-4 bg-light rounded-3 border text-muted">
            ไม่พบรายการคัดกรอง FIT Test ตามเงื่อนไขที่เลือก
          </div>
        ) : (
          <>
            <div className="table-responsive">
              <table className="table table-hover align-middle">
                <thead className="table-light">
                  <tr>
                    {canMutate && (
                      <th style={{ width: 38 }} className="text-center">
                        <input
                          type="checkbox"
                          className="form-check-input"
                          checked={allPageSelected}
                          onChange={toggleAllVisible}
                          aria-label="เลือกทุกรายการในหน้านี้"
                        />
                      </th>
                    )}
                    <th>ผู้รับบริการ / CID</th>
                    <th>ผล FIT Test</th>
                    <th>ชุดรหัส HOSxP (Z121 / Lab / 1B)</th>
                    <th>สถานะคิว HOSxP &amp; ปิดสิทธิ์</th>
                    <th className="text-end">ดำเนินการ</th>
                  </tr>
                </thead>
                <tbody>
                  {pageItems.map((item) => {
                    const eligible = isPrepareEligible(item);
                    const badgeClass =
                      STATUS_BADGE_MAP[item.queueStatus] || 'bg-light text-dark border';

                    return (
                      <tr key={item.personId}>
                        {canMutate && (
                          <td className="text-center">
                            <input
                              type="checkbox"
                              className="form-check-input"
                              disabled={!eligible}
                              checked={eligible && selectedHistoryIds.has(item.historyId)}
                              onChange={() => toggleOne(item.historyId)}
                              aria-label={`เลือก ${item.fullname}`}
                            />
                          </td>
                        )}
                        <td>
                          <div className="fw-bold text-dark">
                            {item.fullname}{' '}
                            <span className="small fw-normal text-muted">({item.age} ปี)</span>
                          </div>
                          <div className="small text-muted">
                            บ้าน {item.house || '-'} ม.{item.moo || '-'} • ตรวจ{' '}
                            {formatDateBE(item.screenDate) || item.screenDate || '-'}
                          </div>
                          <div className="d-flex align-items-center gap-1 mt-1 flex-wrap">
                            <code className="small text-primary">{item.cid}</code>
                            {item.hasValidCid && (
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-secondary py-0 px-2 rounded-pill"
                                style={{ fontSize: '.7rem' }}
                                onClick={() => copyText(`cid:${item.personId}`, item.cid)}
                              >
                                {copiedKey === `cid:${item.personId}` ? '✓ แล้ว' : '📋 CID'}
                              </button>
                            )}
                            <span className="badge bg-light text-secondary border" style={{ fontSize: '.7rem' }}>
                              {item.personId}
                            </span>
                            {item.source === 'baseline' && (
                              <span
                                className="badge bg-info-subtle text-info-emphasis border border-info-subtle"
                                style={{ fontSize: '.68rem' }}
                              >
                                ผลเดิมปีก่อน
                              </span>
                            )}
                          </div>
                        </td>

                        <td>
                          {item.hasPositive ? (
                            <div>
                              <span className="badge bg-danger">! ผิดปกติ (Positive)</span>
                              <div className="text-danger fw-bold mt-1" style={{ fontSize: '.72rem' }}>
                                ⚠️ ตามนัดส่องกล้องลำไส้
                              </div>
                            </div>
                          ) : item.screenResult === 'ปกติ' ? (
                            <span className="badge bg-success-subtle text-success border border-success-subtle">
                              ✓ ปกติ (Negative)
                            </span>
                          ) : (
                            <span className="text-muted small">-</span>
                          )}
                        </td>

                        <td style={{ maxWidth: 230 }}>
                          {item.hosxp?.ppCode ? (
                            <div>
                              <div className="d-flex flex-wrap gap-1 mb-1">
                                <span className="badge bg-light text-dark border" style={{ fontSize: '.72rem' }}>
                                  {item.hosxp.diagnosis} / {item.hosxp.pttype}
                                </span>
                                <span className="badge bg-light text-dark border" style={{ fontSize: '.72rem' }}>
                                  Lab {item.hosxp.labCode}
                                </span>
                                <span className="badge bg-success-subtle text-success border border-success-subtle" style={{ fontSize: '.72rem' }}>
                                  {item.hosxp.estimatedPrice} บ.
                                </span>
                              </div>
                              <div className="d-flex flex-wrap gap-1 mb-1 align-items-center">
                                <span
                                  className="badge bg-info-subtle text-info-emphasis border border-info-subtle"
                                  style={{ fontFamily: 'monospace', fontSize: '.74rem' }}
                                >
                                  {item.hosxp.ppCode}
                                </span>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-primary py-0 px-2 rounded-pill"
                                  style={{ fontSize: '.72rem' }}
                                  onClick={() =>
                                    copyText(
                                      `fit:${item.personId}`,
                                      `Dx:${item.hosxp.diagnosis} Lab:${item.hosxp.labCode} Fee:${item.hosxp.feeCode} 1B:${item.hosxp.ppCode}`
                                    )
                                  }
                                >
                                  {copiedKey === `fit:${item.personId}` ? '✓ คัดลอกแล้ว' : '📋 คัดลอกชุดรหัส'}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <span className="small text-muted">-</span>
                          )}
                        </td>

                        <td>
                          <span className={`badge border ${badgeClass}`}>
                            {FIT_QUEUE_STATUS_LABELS[item.queueStatus] || item.queueStatus}
                          </span>
                          {item.vn && (
                            <div className="small text-success fw-semibold mt-1">
                              VN: {item.vn}
                              {item.labOrderNumber ? ` • แล็บ ${item.labOrderNumber}` : ''}
                            </div>
                          )}
                          {item.queueStatus === 'imported' && (
                            <div className="d-flex flex-wrap gap-1 mt-1">
                              {item.isClosedRights ? (
                                <span
                                  className="badge bg-success-subtle text-success border border-success-subtle"
                                  style={{ fontSize: '.69rem' }}
                                >
                                  🔐 ปิดสิทธิ์แล้ว
                                  {item.closeInfo?.authenCode
                                    ? ` • Authen: ${item.closeInfo.authenCode}`
                                    : ''}
                                </span>
                              ) : item.closeInfo?.state === 'reconcile' ? (
                                <span
                                  className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle"
                                  style={{ fontSize: '.69rem' }}
                                >
                                  ⚠️ รอตรวจผลปิดสิทธิ์ สปสช.
                                </span>
                              ) : item.closeInfo?.state ? (
                                <span
                                  className="badge bg-primary-subtle text-primary-emphasis border border-primary-subtle"
                                  style={{ fontSize: '.69rem' }}
                                >
                                  ⏳ อยู่ในคิวปิดสิทธิ์ สปสช.
                                </span>
                              ) : null}

                              {item.hasInvoice ? (
                                <span
                                  className="badge bg-light text-success border border-success-subtle"
                                  style={{ fontSize: '.68rem' }}
                                >
                                  🧾 การเงินแล้ว
                                </span>
                              ) : (
                                <span
                                  className="badge bg-light text-secondary border"
                                  style={{ fontSize: '.68rem' }}
                                >
                                  ⏳ รอออกใบแจ้งหนี้ HOSxP
                                </span>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="text-end">
                          <div className="d-inline-flex gap-1 flex-wrap justify-content-end">
                            {canMutate && item.hasPositive && (
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-danger rounded-pill fw-semibold"
                                onClick={() => setReferralItem(item)}
                              >
                                📄 ออกบัตรนัด A4
                              </button>
                            )}
                            {canMutate && eligible && (
                              <button
                                type="button"
                                className="btn btn-sm btn-primary rounded-pill fw-semibold"
                                disabled={busyAction}
                                onClick={() => submitApproveAndPrepare([item.historyId])}
                              >
                                🚀 อนุมัติ &amp; ส่ง LAN
                              </button>
                            )}
                            <a
                              href={`/screening?${new URLSearchParams({
                                kpi: 'FOBT',
                                q: item.fullname && item.fullname !== '-' ? item.fullname : item.cid,
                              }).toString()}`}
                              className="btn btn-sm btn-outline-secondary rounded-pill"
                            >
                              🪪 หน้าคัดกรอง / ปิดสิทธิ์
                            </a>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="d-flex justify-content-between align-items-center mt-2">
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
          </>
        )}

        <details className="mt-3 border rounded-3 bg-light px-3 py-2 small">
          <summary className="fw-bold text-primary" style={{ cursor: 'pointer' }}>
            💻 คำสั่งรันตัวเชื่อม LAN FIT Test &amp; กำลังส่งอัตโนมัติ (5 Visit/นาที • ปิดสิทธิ์ 10 ราย/นาที)
          </summary>
          <div className="mt-2 text-dark">
            <p className="mb-2 text-muted">
              เมื่อกด <strong>🚀 อนุมัติ &amp; ส่ง LAN</strong> ตัวรันอัตโนมัติบนเครื่อง LAN จะดูดสร้าง Visit FIT (Lab {FIT_HOSXP_MAPPING.labCode}, ค่าบริการ {FIT_HOSXP_MAPPING.feeCode} = {FIT_HOSXP_MAPPING.price} บ.) อัตโนมัติรอบละ 5 คน/นาที และปิดสิทธิ์ สปสช. (`PG0060001`) รอบละ 10 คน/นาที
            </p>
            <div className="mb-1 fw-semibold">ตรวจ Catalog และสิทธิ์อ่าน (Read-Only Preflight):</div>
            <pre className="bg-white border rounded p-2 mb-2" style={{ fontSize: '.75rem' }}>
              node scripts/hosxp-fit-preflight.cjs
            </pre>
            <div className="mb-1 fw-semibold">รันนำเข้า FIT ตามรหัสงาน (Preparation ID):</div>
            <pre className="bg-white border rounded p-2 mb-0" style={{ fontSize: '.75rem' }}>
              node scripts/hosxp-fit-import.cjs --job=&lt;preparation_id&gt; --write --confirm-fit-write
            </pre>
          </div>
        </details>
      </div>
      {referralItem && (
        <ScreeningReferralModal
          type="FIT"
          person={{
            personId: referralItem.personId,
            fullname: referralItem.fullname,
            age: referralItem.age,
            house: referralItem.house,
            moo: referralItem.moo,
            cid: referralItem.cid,
            screenDate: referralItem.screenDate,
          }}
          onClose={() => setReferralItem(null)}
        />
      )}
    </div>
  );
}
