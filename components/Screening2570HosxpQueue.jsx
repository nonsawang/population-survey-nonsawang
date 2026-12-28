'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  QUEUE_STATUS_LABELS,
  buildScreening2570HosxpCsv,
  buildScreening2570HosxpPrintHtml,
  formatDateBE,
} from '@/lib/screening-2570-hosxp.mjs';
import {
  bangkokTodayIso,
  isTodayFilterActive,
  toggleTodayDateRange,
} from '@/lib/queue-quick-filters.mjs';

const PAGE_SIZE = 25;

const STATUS_BADGE_MAP = {
  ready: 'bg-primary-subtle text-primary border-primary-subtle',
  needs_review: 'bg-warning-subtle text-warning-emphasis border-warning-subtle',
  needs_resync: 'bg-info-subtle text-info-emphasis border-info-subtle',
  approved_for_lan: 'bg-primary text-white border-primary',
  lan_conflict: 'bg-danger-subtle text-danger border-danger',
  synced: 'bg-success-subtle text-success border-success-subtle',
  blocked_temp_person: 'bg-danger-subtle text-danger border-danger-subtle',
};

export default function Screening2570HosxpQueue({ user, refreshKey = 0, onOpenPerson, onQueueMutated }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState('pending');
  const [scopeFilter, setScopeFilter] = useState('all');
  const [mooFilter, setMooFilter] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const [appliedQ, setAppliedQ] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);

  // Selection & action state
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [batchNote, setBatchNote] = useState('');
  const [busyAction, setBusyAction] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');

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
        scope: scopeFilter,
      });
      if (mooFilter) qs.set('moo', mooFilter);
      if (appliedQ.trim()) qs.set('q', appliedQ.trim());
      if (dateFrom) qs.set('dateFrom', dateFrom);
      if (dateTo) qs.set('dateTo', dateTo);

      const res = await fetch(`/api/health-screening-2570/hosxp-queue?${qs}`, {
        cache: 'no-store',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'โหลดคิวคัดกรอง 2570 ไม่สำเร็จ');
      }
      setData(json);
      setSelectedIds(new Set());
    } catch (err) {
      setError(err.message || 'โหลดคิวคัดกรอง 2570 ไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, scopeFilter, mooFilter, appliedQ, dateFrom, dateTo]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue, refreshKey]);

  const summary = data?.summary || {
    total: 0,
    pendingSync: 0,
    ready: 0,
    needsReview: 0,
    needsResync: 0,
    approvedForLan: 0,
    lanConflict: 0,
    synced: 0,
    blockedTemp: 0,
    with1B: 0,
    withNcd35: 0,
  };
  const items = useMemo(() => data?.items || [], [data]);
  const villages = data?.villages || [];

  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageItems = items.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const selectablePageItems = pageItems.filter(
    (it) => !it.isTempPerson && it.queueStatus !== 'synced'
  );
  const allPageSelected =
    selectablePageItems.length > 0 &&
    selectablePageItems.every((it) => selectedIds.has(it.personId));

  const toggleAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allPageSelected) {
        for (const it of selectablePageItems) next.delete(it.personId);
      } else {
        for (const it of selectablePageItems) next.add(it.personId);
      }
      return next;
    });
  };

  const toggleOne = (pid) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(pid)) next.delete(pid);
      else next.add(pid);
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
      // Fallback below
    }
    if (typeof window !== 'undefined') {
      window.prompt('คัดลอกข้อความนี้:', text);
    }
  };

  const submitSyncUpdate = async ({ action, personIds, hosxpVn = '', note = '' }) => {
    if (busyAction || !personIds.length) return;
    setBusyAction(true);
    setError('');
    try {
      const res = await fetch('/api/health-screening-2570/hosxp-queue', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, personIds, hosxpVn, note }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'บันทึกสถานะไม่สำเร็จ');
      }
      const actionTextMap = {
        mark_synced: `ยืนยัน "คีย์ลง HOSxP แล้ว" จำนวน ${json.updatedCount} คนเรียบร้อย`,
        unmark_synced: `ยกเลิกสถานะคีย์แล้ว จำนวน ${json.updatedCount} คน เรียบร้อย`,
        approve_for_lan: `อนุมัติส่ง LAN HOSxP จำนวน ${json.updatedCount} คนเรียบร้อย`,
        cancel_lan_approval: `ยกเลิกการอนุมัติส่ง LAN จำนวน ${json.updatedCount} คน เรียบร้อย`,
      };
      setNotice({
        type: 'success',
        text: actionTextMap[action] || `อัปเดตสถานะ ${json.updatedCount} คนเรียบร้อย`,
      });
      await loadQueue();
      onQueueMutated?.();
    } catch (err) {
      setNotice({ type: 'danger', text: err.message || 'บันทึกสถานะไม่สำเร็จ' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleApproveLanSingle = (item) => {
    if (!canMutate || busyAction || item.isTempPerson || !item.hasValidCid) return;
    submitSyncUpdate({
      action: 'approve_for_lan',
      personIds: [item.personId],
    });
  };

  const handleCancelLanApproval = (item) => {
    if (!canMutate || busyAction) return;
    if (
      typeof window !== 'undefined' &&
      !window.confirm(`ต้องการยกเลิกการอนุมัติส่ง LAN ของ "${item.fullname}" ใช่หรือไม่?`)
    ) {
      return;
    }
    submitSyncUpdate({
      action: 'cancel_lan_approval',
      personIds: [item.personId],
    });
  };

  const handleBatchApproveLan = () => {
    const selectedSet = new Set(selectedIds);
    const eligibleIds = items
      .filter(
        (it) =>
          selectedSet.has(it.personId) &&
          !it.isTempPerson &&
          it.hasValidCid &&
          ['ready', 'needs_review', 'needs_resync', 'lan_conflict'].includes(it.queueStatus)
      )
      .map((it) => it.personId);
    if (!canMutate || busyAction) return;
    if (!eligibleIds.length) {
      setNotice({
        type: 'warning',
        text: 'กรุณาเลือกรายชื่อที่มีเลขบัตรประชาชน 13 หลักถูกต้อง และยังไม่ถูกอนุมัติส่ง LAN',
      });
      return;
    }
    submitSyncUpdate({
      action: 'approve_for_lan',
      personIds: eligibleIds,
      note: batchNote.trim(),
    });
    setBatchNote('');
  };

  const handleMarkSingle = (item) => {
    if (!canMutate || busyAction || item.isTempPerson) return;
    let vn = '';
    if (typeof window !== 'undefined') {
      const entered = window.prompt(
        `ยืนยันคีย์ผลคัดกรอง 2570 ของ "${item.fullname}" ลง HOSxP แล้ว\nระบุเลข VN (ไม่บังคับ — เว้นว่างได้):`,
        item.syncInfo?.hosxpVn || ''
      );
      if (entered === null) return;
      vn = entered.trim();
    }
    submitSyncUpdate({
      action: 'mark_synced',
      personIds: [item.personId],
      hosxpVn: vn,
    });
  };

  const handleUnmarkSingle = (item) => {
    if (!canMutate || busyAction) return;
    if (
      typeof window !== 'undefined' &&
      !window.confirm(`ต้องการย้อนสถานะของ "${item.fullname}" กลับไปเป็นรอคีย์ HOSxP ใช่หรือไม่?`)
    ) {
      return;
    }
    submitSyncUpdate({
      action: 'unmark_synced',
      personIds: [item.personId],
    });
  };

  const handleBatchMark = () => {
    const ids = Array.from(selectedIds);
    if (!canMutate || !ids.length || busyAction) return;
    submitSyncUpdate({
      action: 'mark_synced',
      personIds: ids,
      note: batchNote.trim(),
    });
    setBatchNote('');
  };

  const exportCsv = () => {
    if (!items.length) return;
    const csv = buildScreening2570HosxpCsv(items);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hosxp-screening-2570-${new Date().toISOString().slice(0, 10)}.csv`;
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
      pending: 'รอคีย์ HOSxP',
      ready: 'พร้อมคีย์ทันที',
      needs_review: 'ควรตรวจสอบค่า',
      needs_resync: 'แก้ไขหลังคีย์',
      approved_for_lan: 'อนุมัติแล้ว — รอ LAN ส่ง HOSxP',
      lan_conflict: 'LAN แจ้งชน / ต้องตรวจสอบ',
      synced: 'คีย์ลง HOSxP แล้ว',
      blocked_temp_person: 'รอขึ้นทะเบียน (P-...)',
      all: 'ทุกรายการ',
    };
    const html = buildScreening2570HosxpPrintHtml({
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
      label: '⏳ รอคีย์ HOSxP',
      val: summary.pendingSync,
      color: '#2563eb',
      sub: summary.needsResync > 0 ? `มีแก้ไขหลังคีย์ ${summary.needsResync}` : 'พร้อมคีย์ + ตรวจค่า',
    },
    {
      key: 'ready',
      label: '✅ พร้อมคีย์ทันที',
      val: summary.ready,
      color: '#0d9488',
      sub: 'ค่าปกติ/ผ่านเกณฑ์ตรวจ',
    },
    {
      key: 'needs_review',
      label: '⚠️ พบค่าควรตรวจ',
      val: summary.needsReview,
      color: '#d97706',
      sub: 'BP/น้ำหนัก/DTX ควรเช็ก',
    },
    {
      key: 'approved_for_lan',
      label: '🚀 รอ LAN ส่ง HOSxP',
      val: summary.approvedForLan,
      color: '#4f46e5',
      sub: 'อนุมัติแล้ว รอเครื่อง LAN',
    },
    {
      key: 'lan_conflict',
      label: '🚨 LAN แจ้งชน/ต้องตรวจ',
      val: summary.lanConflict,
      color: '#b91c1c',
      sub: 'พบข้อมูลชนใน HOSxP',
    },
    {
      key: 'synced',
      label: '✔️ คีย์ลง HOSxP แล้ว',
      val: summary.synced,
      color: '#16a34a',
      sub: 'ยืนยันนำเข้าแล้ว',
    },
    {
      key: 'blocked_temp_person',
      label: '🚫 รอขึ้นทะเบียน (P-...)',
      val: summary.blockedTemp,
      color: '#dc2626',
      sub: 'ต้องมี CID/HOSxP ก่อน',
    },
  ];

  return (
    <div className="card shadow-sm border" style={{ borderRadius: 16, borderColor: '#e2e8f0' }}>
      <div
        className="card-header text-white py-2 px-3 d-flex justify-content-between align-items-center flex-wrap gap-2"
        style={{ background: '#0f766e', borderRadius: '15px 15px 0 0' }}
      >
        <div>
          <h6 className="mb-0 fw-bold">
            🏥 คิวตรวจ &amp; ส่งออกผลคัดกรอง 2570 ลง HOSxP (ชุดรหัส 1B &amp; DM/HT)
          </h6>
          <small className="opacity-75">
            ตรวจสอบค่าผิดปกติจาก อสม., คัดลอก/Export ชุดรหัส PP Special (1B...) และค่า DM/HT เพื่อนำเข้า HOSxP
          </small>
        </div>
        <div className="d-flex gap-2 flex-wrap">
          <button
            type="button"
            className="btn btn-sm btn-light fw-bold rounded-pill px-3"
            disabled={loading || !items.length}
            onClick={exportCsv}
          >
            📥 Export ชุดรหัส 1B / DMHT (CSV) ({items.length})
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

        {/* Clickable Summary Cards */}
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
                  <div className="fw-bold text-dark" style={{ fontSize: '.84rem' }}>
                    {c.label}
                  </div>
                  <div className="fs-4 fw-bold my-1" style={{ color: c.color }}>
                    {Number(c.val || 0).toLocaleString('th-TH')}
                  </div>
                  <div className="text-muted" style={{ fontSize: '.72rem' }}>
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
            <label className="small fw-semibold mb-1" htmlFor="q2570-search">
              ค้นหา ชื่อ / CID / บ้าน / รหัส 1B
            </label>
            <input
              id="q2570-search"
              type="search"
              className="form-control form-control-sm"
              placeholder="เช่น 1B1260, สมชาย, 24/1..."
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
            />
          </div>
          <div className="col-6 col-md-2">
            <label className="small fw-semibold mb-1" htmlFor="q2570-moo">
              หมู่บ้าน
            </label>
            <select
              id="q2570-moo"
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
            <label className="small fw-semibold mb-1" htmlFor="q2570-scope">
              กลุ่มข้อมูล
            </label>
            <select
              id="q2570-scope"
              className="form-select form-select-sm"
              value={scopeFilter}
              onChange={(e) => {
                setScopeFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">ทั้งหมด ({summary.total})</option>
              <option value="has_1b">มีรหัส 1B ({summary.with1B})</option>
              <option value="ncd_35plus">DM/HT 35+ ({summary.withNcd35})</option>
            </select>
          </div>
          <div className="col-6 col-md-2">
            <label className="small fw-semibold mb-1" htmlFor="q2570-from">
              ตั้งแต่คัดกรอง
            </label>
            <input
              id="q2570-from"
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
            <label className="small fw-semibold mb-1" htmlFor="q2570-to">
              ถึงวันที่
            </label>
            <input
              id="q2570-to"
              type="date"
              className="form-control form-control-sm"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="col-12 col-md-1 d-flex gap-1">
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

        {/* Status Quick Row + Batch Mark Bar */}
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
                    ⏳ รออนุมัติ ({summary.pendingSync})
                  </button>
                  {summary.lanConflict > 0 && (
                    <button
                      type="button"
                      className={`btn btn-sm rounded-pill px-3 ${
                        statusFilter === 'lan_conflict' ? 'btn-danger fw-bold' : 'btn-outline-danger'
                      }`}
                      onClick={() => {
                        setStatusFilter((s) => (s === 'lan_conflict' ? 'all' : 'lan_conflict'));
                        setPage(1);
                      }}
                    >
                      ⚠️ มีปัญหา ({summary.lanConflict})
                    </button>
                  )}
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
                      setScopeFilter('all');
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
            {summary.needsResync > 0 && (
              <button
                type="button"
                className={`btn btn-sm rounded-pill px-3 ${
                  statusFilter === 'needs_resync' ? 'btn-info fw-bold' : 'btn-outline-info text-dark'
                }`}
                onClick={() => {
                  setStatusFilter('needs_resync');
                  setPage(1);
                }}
              >
                🔄 แก้ไขหลังคีย์ ({summary.needsResync})
              </button>
            )}
          </div>

          {canMutate && selectedIds.size > 0 && (
            <div className="d-flex align-items-center gap-2 flex-wrap bg-success-subtle border border-success-subtle rounded-4 px-3 py-1">
              <span className="small fw-bold text-success-emphasis">
                เลือก {selectedIds.size} คน:
              </span>
              <input
                type="text"
                className="form-control form-control-sm"
                style={{ width: 160 }}
                placeholder="หมายเหตุ/VN ชุดนี้ (ถ้ามี)"
                value={batchNote}
                onChange={(e) => setBatchNote(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-sm btn-primary rounded-pill fw-bold"
                disabled={busyAction}
                onClick={handleBatchApproveLan}
              >
                🚀 อนุมัติส่ง LAN ({selectedIds.size})
              </button>
              <button
                type="button"
                className="btn btn-sm btn-success rounded-pill fw-bold"
                disabled={busyAction}
                onClick={handleBatchMark}
              >
                ✅ ยืนยัน &ldquo;คีย์มือลง HOSxP แล้ว&rdquo; ({selectedIds.size})
              </button>
            </div>
          )}
        </div>

        {loading ? (
          <div className="text-center py-4 text-muted">
            <span className="spinner-border spinner-border-sm me-2 text-primary" />
            กำลังโหลดและตรวจสอบข้อมูลคัดกรอง 2570...
          </div>
        ) : error ? (
          <div role="alert" className="alert alert-danger py-2 px-3 small">
            ⚠️ {error}
          </div>
        ) : items.length === 0 ? (
          <div className="text-center py-4 bg-light rounded-3 border text-muted">
            ไม่พบรายการคัดกรอง 2570 ตามเงื่อนไขที่เลือก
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
                    <th>ค่า DM / HT &amp; สัดส่วน</th>
                    <th>ชุดรหัส PP Special (1B...)</th>
                    <th>สถานะคิว HOSxP</th>
                    <th className="text-end">ดำเนินการ</th>
                  </tr>
                </thead>
                <tbody>
                  {pageItems.map((item) => {
                    const d = item.dmht || {};
                    const selectable = !item.isTempPerson && item.queueStatus !== 'synced';
                    const badgeClass =
                      STATUS_BADGE_MAP[item.queueStatus] || 'bg-light text-dark border';

                    return (
                      <tr key={item.personId}>
                        {canMutate && (
                          <td className="text-center">
                            <input
                              type="checkbox"
                              className="form-check-input"
                              disabled={!selectable}
                              checked={selectedIds.has(item.personId)}
                              onChange={() => toggleOne(item.personId)}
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
                          </div>
                        </td>

                        <td>
                          <div className="small">
                            {d.weightKg !== null || d.heightCm !== null ? (
                              <div>
                                น.น.{d.weightKg ?? '-'} กก. • ส.ส.{d.heightCm ?? '-'} ซม.
                                {d.bmi ? ` • BMI ${d.bmi}` : ''}
                                {d.waistCm !== null ? ` • เอว ${d.waistCm}` : ''}
                              </div>
                            ) : (
                              <span className="text-muted">ยังไม่มี น.น./ส.ส.</span>
                            )}
                            {d.sbp1 !== null && (
                              <div>
                                BP1: <strong>{d.sbp1}/{d.dbp1 ?? '-'}</strong>
                                {d.sbp2 !== null && (
                                  <>
                                    {' '}• BP2: <strong>{d.sbp2}/{d.dbp2 ?? '-'}</strong>
                                  </>
                                )}
                              </div>
                            )}
                            {d.dtxMgDl !== null && (
                              <div>
                                DTX: <strong>{d.dtxMgDl}</strong> ({d.fastingLabel})
                              </div>
                            )}
                            {(d.familyDm || d.familyHt) && (
                              <div className="text-muted" style={{ fontSize: '.72rem' }}>
                                ครอบครัว:{' '}
                                {[d.familyDm ? 'DM' : '', d.familyHt ? 'HT' : '']
                                  .filter(Boolean)
                                  .join(', ')}
                              </div>
                            )}
                          </div>
                          {item.warnings.length > 0 && (
                            <div className="d-flex flex-wrap gap-1 mt-1">
                              {item.warnings.map((w) => (
                                <span
                                  key={w}
                                  className="badge bg-warning text-dark"
                                  style={{ fontSize: '.7rem' }}
                                >
                                  ⚠ {w}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>

                        <td style={{ maxWidth: 250 }}>
                          {item.ppSpecialCodes.length > 0 ? (
                            <div>
                              <div className="d-flex flex-wrap gap-1 mb-1">
                                {item.ppSpecialCodes.map((code) => (
                                  <span
                                    key={code}
                                    className="badge bg-info-subtle text-info-emphasis border border-info-subtle"
                                    style={{ fontFamily: 'monospace', fontSize: '.74rem' }}
                                  >
                                    {code}
                                  </span>
                                ))}
                              </div>
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-primary py-0 px-2 rounded-pill"
                                style={{ fontSize: '.72rem' }}
                                onClick={() =>
                                  copyText(`1b:${item.personId}`, item.ppSpecialCodes.join(', '))
                                }
                              >
                                {copiedKey === `1b:${item.personId}`
                                  ? '✓ คัดลอก 1B แล้ว'
                                  : '📋 คัดลอก 1B'}
                              </button>
                              {item.hosxpCodeNotes?.length > 0 && (
                                <div className="text-muted mt-1" style={{ fontSize: '.68rem' }}>
                                  {item.hosxpCodeNotes.join(', ')}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="small text-muted">-</span>
                          )}
                        </td>

                        <td>
                          <span className={`badge border ${badgeClass}`}>
                            {QUEUE_STATUS_LABELS[item.queueStatus] || item.queueStatus}
                          </span>
                          {item.syncInfo?.hosxpVn && (
                            <div className="small text-success fw-semibold mt-1">
                              VN: {item.syncInfo.hosxpVn}
                            </div>
                          )}
                          {item.queueStatus === 'synced' && item.syncInfo?.source === 'lan_auto' && (
                            <div className="mt-1 d-flex flex-wrap gap-1 align-items-center">
                              <span
                                className="badge bg-indigo-subtle text-primary-emphasis border border-primary-subtle rounded-pill"
                                style={{ fontSize: '.68rem', background: '#eef2ff' }}
                              >
                                🤖 LAN นำเข้า
                              </span>
                              {item.syncInfo.dmhtStatus === 'written' && (
                                <span
                                  className="badge bg-success-subtle text-success border border-success-subtle rounded-pill"
                                  style={{ fontSize: '.68rem' }}
                                >
                                  🩺 DM/HT บัญชี 1
                                </span>
                              )}
                              {item.syncInfo.writtenCodes?.length > 0 && (
                                <span className="text-muted" style={{ fontSize: '.7rem' }}>
                                  เข้า 1B: {item.syncInfo.writtenCodes.length} รหัส
                                  {item.syncInfo.skippedCodes?.length > 0
                                    ? ` • ข้ามซ้ำ: ${item.syncInfo.skippedCodes.length}`
                                    : ''}
                                </span>
                              )}
                            </div>
                          )}
                          {item.queueStatus === 'approved_for_lan' && (
                            <div className="text-muted mt-1" style={{ fontSize: '.72rem' }}>
                              อนุมัติโดย {item.syncInfo?.approvedBy || item.syncInfo?.syncedBy || '-'}{' '}
                              {item.syncInfo?.approvedAt
                                ? `(${new Date(item.syncInfo.approvedAt).toLocaleDateString('th-TH')})`
                                : ''}
                            </div>
                          )}
                          {item.queueStatus === 'lan_conflict' && (
                            <div
                              className="alert alert-danger py-1 px-2 mt-1 mb-0"
                              style={{ fontSize: '.72rem' }}
                            >
                              <div className="fw-bold">
                                ⚠️ {item.syncInfo?.errorCode || 'LAN_CONFLICT'}
                              </div>
                              <div>
                                {item.syncInfo?.errorMessage || 'กรุณาตรวจสอบข้อมูลใน HOSxP'}
                              </div>
                              {item.syncInfo?.conflictAt && (
                                <div className="text-muted">
                                  เมื่อ {new Date(item.syncInfo.conflictAt).toLocaleDateString('th-TH')}
                                </div>
                              )}
                            </div>
                          )}
                          {item.queueStatus === 'synced' && item.syncInfo?.syncedAt && (
                            <div className="text-muted" style={{ fontSize: '.72rem' }}>
                              โดย {item.syncInfo.syncedBy || '-'} (
                              {new Date(item.syncInfo.syncedAt).toLocaleDateString('th-TH')})
                            </div>
                          )}
                          {item.isTempPerson && (
                            <div className="text-danger mt-1" style={{ fontSize: '.72rem' }}>
                              ขึ้นทะเบียน HOSxP และรวมรหัส P-... ก่อนส่ง
                            </div>
                          )}
                        </td>

                        <td className="text-end">
                          <div className="d-inline-flex gap-1 flex-wrap justify-content-end">
                            {onOpenPerson && (
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-primary rounded-pill"
                                onClick={() => onOpenPerson(item)}
                              >
                                ✏️ ตรวจ/แก้ฟอร์ม
                              </button>
                            )}
                            {canMutate &&
                              !item.isTempPerson &&
                              item.hasValidCid &&
                              ['ready', 'needs_review', 'needs_resync', 'lan_conflict'].includes(
                                item.queueStatus
                              ) && (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary rounded-pill fw-semibold"
                                  disabled={busyAction}
                                  onClick={() => handleApproveLanSingle(item)}
                                >
                                  🚀 อนุมัติส่ง LAN
                                </button>
                              )}
                            {canMutate && !item.isTempPerson && (
                              item.queueStatus === 'synced' ? (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-secondary rounded-pill"
                                  disabled={busyAction}
                                  onClick={() => handleUnmarkSingle(item)}
                                >
                                  ↩️ ยกเลิก
                                </button>
                              ) : item.queueStatus === 'approved_for_lan' ? (
                                <>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-outline-secondary rounded-pill"
                                    disabled={busyAction}
                                    onClick={() => handleCancelLanApproval(item)}
                                  >
                                    ↩️ ยกเลิกอนุมัติ
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-success rounded-pill fw-semibold"
                                    disabled={busyAction}
                                    onClick={() => handleMarkSingle(item)}
                                  >
                                    ✅ คีย์มือแล้ว
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-success rounded-pill fw-semibold"
                                  disabled={busyAction}
                                  onClick={() => handleMarkSingle(item)}
                                >
                                  ✅ คีย์มือแล้ว
                                </button>
                              )
                            )}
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
            💻 คำสั่งรันตัวเชื่อม LAN HOSxP (ระยะที่ 2 — อัตโนมัติทุก 1 นาที &amp; คำสั่ง IT)
          </summary>
          <div className="mt-2 text-dark">
            <p className="mb-2 text-muted">
              1) กด <strong>🚀 อนุมัติส่ง LAN</strong> ให้รายชื่อที่ตรวจสอบแล้วในหน้านี้ — ตัวรันอัตโนมัติบนเครื่อง LAN จะดูดส่งเข้า HOSxP เองทุก 1 นาที (รอบละไม่เกิน 5 คน) ส่วนปุ่ม <strong>✅ คีย์มือแล้ว</strong> ใช้เฉพาะกรณีกำหนดว่าคีย์เองใน HOSxP แล้วเท่านั้น &nbsp;|&nbsp;
              2) หากต้องการทดสอบ Dry-Run หรือดูดส่งทันทีผ่าน PowerShell (ตั้งค่าใน <code>.env.sync</code>):
            </p>
            <div className="mb-1 fw-semibold">ตรวจ Catalog และสิทธิ์อ่าน (Read-Only Preflight):</div>
            <pre className="bg-white border rounded p-2 mb-2" style={{ fontSize: '.75rem' }}>
              node scripts/hosxp-screening2570-preflight.cjs
            </pre>
            <div className="mb-1 fw-semibold">ทดสอบจับคู่คิวที่อนุมัติแล้วแบบไม่เขียนลง HOSxP (Dry-Run):</div>
            <pre className="bg-white border rounded p-2 mb-2" style={{ fontSize: '.75rem' }}>
              node scripts/hosxp-screening2570-import.cjs --all-approved --limit=5
            </pre>
            <div className="mb-1 fw-semibold">นำเข้าจริงรายบุคคล (ต้องตั้ง HOSXP_IMPORT_ENABLED=true และติดตั้ง ledger SQL แล้ว):</div>
            <pre className="bg-white border rounded p-2 mb-2" style={{ fontSize: '.75rem' }}>
              node scripts/hosxp-screening2570-import.cjs --person=&lt;person_id&gt; --write --confirm-screening2570-write
            </pre>
            <div className="mb-1 fw-semibold">นำเข้าจริงแบบจำกัดจำนวนรอบ (สูงสุด 20 คนต่อรอบ):</div>
            <pre className="bg-white border rounded p-2 mb-0" style={{ fontSize: '.75rem' }}>
              node scripts/hosxp-screening2570-import.cjs --all-approved --limit=5 --write --confirm-screening2570-write
            </pre>
          </div>
        </details>
      </div>
    </div>
  );
}
