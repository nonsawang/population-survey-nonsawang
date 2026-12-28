'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  HEP_HOSXP_MAPPING,
  HEP_QUEUE_STATUS_LABELS,
  buildHepHosxpCodes,
  buildHepHosxpCsv,
  buildHepHosxpPrintHtml,
} from '@/lib/hep-screening-hosxp.mjs';
import { formatDateBE } from '@/lib/screening-2570-hosxp.mjs';
import ScreeningReferralModal from './ScreeningReferralModal';
import {
  bangkokTodayIso,
  isTodayFilterActive,
  toggleTodayDateRange,
} from '@/lib/queue-quick-filters.mjs';

const PAGE_SIZE = 25;

const STATUS_BADGE_MAP = {
  ready: 'bg-primary-subtle text-primary border-primary-subtle',
  needs_split: 'bg-warning-subtle text-warning-emphasis border-warning-subtle',
  needs_resync: 'bg-info-subtle text-info-emphasis border-info-subtle',
  approved_for_lan: 'bg-primary text-white border-primary',
  lan_conflict: 'bg-danger-subtle text-danger border-danger',
  synced: 'bg-success-subtle text-success border-success-subtle',
  blocked_temp_person: 'bg-danger-subtle text-danger border-danger-subtle',
};

function todayBangkok() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export default function HepScreeningHosxpQueue({ user, onQueueMutated }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState('pending');
  const [virusFilter, setVirusFilter] = useState('all');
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
  const [referralItem, setReferralItem] = useState(null);

  // Inline split edit modal state
  const [editingItem, setEditingItem] = useState(null);
  const [editHbv, setEditHbv] = useState('');
  const [editHcv, setEditHcv] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editPlace, setEditPlace] = useState(2);
  const [editAllowAnnualRepeat, setEditAllowAnnualRepeat] = useState(false);
  const [editNote, setEditNote] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');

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
        virus: virusFilter,
      });
      if (mooFilter) qs.set('moo', mooFilter);
      if (appliedQ.trim()) qs.set('q', appliedQ.trim());
      if (dateFrom) qs.set('dateFrom', dateFrom);
      if (dateTo) qs.set('dateTo', dateTo);

      const res = await fetch(`/api/hep-screening?${qs}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'โหลดคิวคัดกรอง HBV/HCV ไม่สำเร็จ');
      }
      setData(json);
      setSelectedIds(new Set());
    } catch (err) {
      setError(err.message || 'โหลดคิวคัดกรอง HBV/HCV ไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, virusFilter, mooFilter, appliedQ, dateFrom, dateTo]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const summary = data?.summary || {
    total: 0,
    pendingSync: 0,
    ready: 0,
    needsSplit: 0,
    needsResync: 0,
    positiveCount: 0,
    approvedForLan: 0,
    lanConflict: 0,
    synced: 0,
    blockedTemp: 0,
    bothTested: 0,
    hbvOnly: 0,
    hcvOnly: 0,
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
      // fallback below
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
      const res = await fetch('/api/hep-screening', {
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
        mark_synced: `ยืนยัน "คีย์มือลง HOSxP แล้ว" จำนวน ${json.updatedCount} คนเรียบร้อย`,
        unmark_synced: `ยกเลิกสถานะคีย์แล้ว จำนวน ${json.updatedCount} คน เรียบร้อย`,
        approve_for_lan: `อนุมัติส่ง LAN HOSxP (HBV/HCV) จำนวน ${json.updatedCount} คนเรียบร้อย`,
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

  const handleMarkSingle = (item) => {
    if (!canMutate || busyAction || item.isTempPerson) return;
    let vn = '';
    if (typeof window !== 'undefined') {
      const entered = window.prompt(
        `ยืนยันคีย์ผลคัดกรอง HBV/HCV ของ "${item.fullname}" ลง HOSxP แล้ว\nระบุเลข VN (ไม่บังคับ — เว้นว่างได้):`,
        item.syncInfo?.hosxpVn || ''
      );
      if (entered === null) return;
      vn = entered.trim();
    }
    submitSyncUpdate({ action: 'mark_synced', personIds: [item.personId], hosxpVn: vn });
  };

  const handleUnmarkSingle = (item) => {
    if (!canMutate || busyAction) return;
    if (
      typeof window !== 'undefined' &&
      !window.confirm(`ต้องการย้อนสถานะของ "${item.fullname}" กลับไปเป็นรอคีย์ HOSxP ใช่หรือไม่?`)
    ) {
      return;
    }
    submitSyncUpdate({ action: 'unmark_synced', personIds: [item.personId] });
  };

  const handleApproveLanSingle = (item) => {
    if (!canMutate || busyAction || item.isTempPerson || !item.hasValidCid || item.needsSplit) return;
    submitSyncUpdate({ action: 'approve_for_lan', personIds: [item.personId] });
  };

  const handleCancelLanApproval = (item) => {
    if (!canMutate || busyAction) return;
    if (
      typeof window !== 'undefined' &&
      !window.confirm(`ต้องการยกเลิกการอนุมัติส่ง LAN ของ "${item.fullname}" ใช่หรือไม่?`)
    ) {
      return;
    }
    submitSyncUpdate({ action: 'cancel_lan_approval', personIds: [item.personId] });
  };

  const handleBatchApproveLan = () => {
    const selectedSet = new Set(selectedIds);
    const eligibleIds = items
      .filter(
        (it) =>
          selectedSet.has(it.personId) &&
          !it.isTempPerson &&
          it.hasValidCid &&
          !it.needsSplit &&
          ['ready', 'needs_resync', 'lan_conflict'].includes(it.queueStatus)
      )
      .map((it) => it.personId);
    if (!canMutate || busyAction) return;
    if (!eligibleIds.length) {
      setNotice({
        type: 'warning',
        text: 'กรุณาเลือกรายชื่อที่มีเลขบัตร 13 หลักถูกต้อง และระบุผลแยก HBV/HCV เรียบร้อยแล้ว',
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

  const openEditModal = (item) => {
    setEditingItem(item);
    setEditHbv(item.hbvResult || '');
    setEditHcv(item.hcvResult || '');
    setEditDate(item.screenDate || todayBangkok());
    setEditPlace(Number(item.servicePlaceTypeId) === 1 ? 1 : 2);
    setEditAllowAnnualRepeat(Boolean(item.allowAnnualRepeat || item.isVhvPerson));
    setEditNote(item.note || '');
    setEditError('');
  };

  const submitEditDetail = async (e) => {
    e.preventDefault();
    if (!editingItem || savingEdit) return;
    if (!editHbv && !editHcv) {
      setEditError('กรุณาเลือกผลตรวจ HBV หรือ HCV อย่างน้อย 1 รายการ');
      return;
    }
    setSavingEdit(true);
    setEditError('');
    try {
      const res = await fetch('/api/hep-screening', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_detail',
          personId: editingItem.personId,
          hbvResult: editHbv,
          hcvResult: editHcv,
          screenDate: editDate,
          servicePlaceTypeId: editPlace,
          allowAnnualRepeat: editAllowAnnualRepeat,
          note: editNote.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'บันทึกผลแยก HBV/HCV ไม่สำเร็จ');
      }
      setNotice({
        type: 'success',
        text: `บันทึกผลแยก HBV/HCV ของ "${editingItem.fullname}" เรียบร้อยแล้ว`,
      });
      setEditingItem(null);
      await loadQueue();
      onQueueMutated?.();
    } catch (err) {
      setEditError(err.message || 'บันทึกผลแยก HBV/HCV ไม่สำเร็จ');
    } finally {
      setSavingEdit(false);
    }
  };

  const editPreview = useMemo(
    () => buildHepHosxpCodes({ hbvResult: editHbv, hcvResult: editHcv }),
    [editHbv, editHcv]
  );

  const exportCsv = () => {
    if (!items.length) return;
    const csv = buildHepHosxpCsv(items);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hosxp-hep-screening-${new Date().toISOString().slice(0, 10)}.csv`;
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
      pending: 'รอนำเข้า HOSxP',
      ready: 'พร้อมนำเข้า (แยก B/C แล้ว)',
      needs_split: 'รอระบุแยกผล HBV/HCV',
      positive: 'ผลบวก HBV/HCV (ตามส่งต่อ)',
      approved_for_lan: 'อนุมัติแล้ว — รอ LAN ส่ง HOSxP',
      lan_conflict: 'LAN แจ้งชน / ต้องตรวจสอบ',
      synced: 'คีย์ลง HOSxP แล้ว',
      blocked_temp_person: 'รอขึ้นทะเบียน (P-...)',
      all: 'ทุกรายการ',
    };
    const html = buildHepHosxpPrintHtml({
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
      label: '⏳ รอนำเข้า HOSxP',
      val: summary.pendingSync,
      color: '#2563eb',
      sub: summary.needsResync > 0 ? `แก้ไขหลังคีย์ ${summary.needsResync}` : 'พร้อมส่ง + รอแยกผล',
    },
    {
      key: 'ready',
      label: '✅ พร้อมนำเข้า (แยก B/C แล้ว)',
      val: summary.ready,
      color: '#0d9488',
      sub: `คู่ ${summary.bothTested} | B ${summary.hbvOnly} | C ${summary.hcvOnly}`,
    },
    {
      key: 'needs_split',
      label: '🧩 รอระบุแยก B/C',
      val: summary.needsSplit,
      color: '#d97706',
      sub: 'ข้อมูลรวมเดิมต้องแยกผล',
    },
    {
      key: 'positive',
      label: '🚨 ผลบวก HBV/HCV',
      val: summary.positiveCount,
      color: '#dc2626',
      sub: 'ตามส่งต่อตรวจ Viral Load',
    },
    {
      key: 'approved_for_lan',
      label: '🚀 รอ LAN ส่ง HOSxP',
      val: summary.approvedForLan,
      color: '#4f46e5',
      sub: 'LAN ส่งอัตโนมัติทุก 1 นาที',
    },
    {
      key: 'synced',
      label: '✔️ คีย์ลง HOSxP แล้ว',
      val: summary.synced,
      color: '#16a34a',
      sub: 'ยืนยันนำเข้าแล้ว',
    },
  ];

  return (
    <div className="card shadow-sm border" style={{ borderRadius: 16, borderColor: '#e2e8f0' }}>
      <div
        className="card-header text-white py-2 px-3 d-flex justify-content-between align-items-center flex-wrap gap-2"
        style={{ background: '#0e7490', borderRadius: '15px 15px 0 0' }}
      >
        <div>
          <h6 className="mb-0 fw-bold">
            🧬 คิวตรวจ &amp; ส่งออกคัดกรองไวรัสตับอักเสบ B / C ลง HOSxP (Lab 10215/10216 &amp; 1B010x/1B011x)
          </h6>
          <small className="opacity-75">
            รวมผลจากหน้าคัดกรอง HBV/HCV, ฟอร์ม 2570 (ข้อ 4) และข้อมูลรวมเดิม เพื่อเตรียมส่ง Lab/PPFS (Z115)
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
            <label className="small fw-semibold mb-1" htmlFor="qhep-search">
              ค้นหา ชื่อ / CID / บ้าน / 1B
            </label>
            <input
              id="qhep-search"
              type="search"
              className="form-control form-control-sm"
              placeholder="เช่น 1B0101, สมชาย, 24/1..."
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
            />
          </div>
          <div className="col-6 col-md-2">
            <label className="small fw-semibold mb-1" htmlFor="qhep-moo">
              หมู่บ้าน
            </label>
            <select
              id="qhep-moo"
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
            <label className="small fw-semibold mb-1" htmlFor="qhep-virus">
              ชุดตรวจ
            </label>
            <select
              id="qhep-virus"
              className="form-select form-select-sm"
              value={virusFilter}
              onChange={(e) => {
                setVirusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">ทั้งหมด ({summary.total})</option>
              <option value="both">ตรวจคู่ B+C (100บ.) ({summary.bothTested})</option>
              <option value="hbv_only">HBV เท่านั้น (50บ.) ({summary.hbvOnly})</option>
              <option value="hcv_only">HCV เท่านั้น (50บ.) ({summary.hcvOnly})</option>
              <option value="legacy">ข้อมูลเดิมรอแยก ({summary.needsSplit})</option>
            </select>
          </div>
          <div className="col-6 col-md-2">
            <label className="small fw-semibold mb-1" htmlFor="qhep-from">
              ตั้งแต่คัดกรอง
            </label>
            <input
              id="qhep-from"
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
            <label className="small fw-semibold mb-1" htmlFor="qhep-to">
              ถึงวันที่
            </label>
            <input
              id="qhep-to"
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
                      setVirusFilter('all');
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
            {summary.lanConflict > 0 && (
              <button
                type="button"
                className={`btn btn-sm rounded-pill px-3 ${
                  statusFilter === 'lan_conflict' ? 'btn-danger fw-bold' : 'btn-outline-danger'
                }`}
                onClick={() => {
                  setStatusFilter('lan_conflict');
                  setPage(1);
                }}
              >
                ⚠️ LAN แจ้งชน ({summary.lanConflict})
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
            กำลังโหลดคิวคัดกรอง HBV/HCV...
          </div>
        ) : error ? (
          <div role="alert" className="alert alert-danger py-2 px-3 small">
            ⚠️ {error}
          </div>
        ) : items.length === 0 ? (
          <div className="text-center py-4 bg-light rounded-3 border text-muted">
            ไม่พบรายการคัดกรอง HBV/HCV ตามเงื่อนไขที่เลือก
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
                    <th>ผลแยก HBV / HCV</th>
                    <th>ชุดรหัส HOSxP (Z115 / Lab / 1B)</th>
                    <th>สถานะคิว HOSxP</th>
                    <th className="text-end">ดำเนินการ</th>
                  </tr>
                </thead>
                <tbody>
                  {pageItems.map((item) => {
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
                            {item.bornBefore2535 && (
                              <span
                                className="badge bg-success-subtle text-success border border-success-subtle"
                                style={{ fontSize: '.68rem' }}
                              >
                                เกิดก่อน 2535
                              </span>
                            )}
                            {(item.allowAnnualRepeat || item.isVhvPerson) && (
                              <span
                                className="badge bg-info-subtle text-info-emphasis border border-info-subtle"
                                style={{ fontSize: '.68rem' }}
                              >
                                👩‍⚕️ อสม. (ตรวจซ้ำได้ทุกปีงบฯ)
                              </span>
                            )}
                            <span className="badge bg-light text-dark border" style={{ fontSize: '.68rem' }}>
                              {item.sourceLabel}
                            </span>
                          </div>
                        </td>

                        <td>
                          {item.needsSplit ? (
                            <div className="small">
                              <span className="badge bg-warning text-dark">
                                ข้อมูลรวมเดิม: {item.legacyResult || 'ตรวจแล้ว'}
                              </span>
                              <div className="text-muted mt-1" style={{ fontSize: '.72rem' }}>
                                กด &ldquo;ระบุ/แก้ผล B/C&rdquo; เพื่อแยกรายตัว
                              </div>
                            </div>
                          ) : (
                            <div className="d-flex flex-column gap-1 small">
                              <div>
                                <strong>HBV:</strong>{' '}
                                {item.hbvResult === 'positive' ? (
                                  <span className="badge bg-danger">! บวก (Positive)</span>
                                ) : item.hbvResult === 'negative' ? (
                                  <span className="badge bg-success-subtle text-success border border-success-subtle">
                                    ✓ ลบ (Negative)
                                  </span>
                                ) : (
                                  <span className="text-muted">ไม่ได้ตรวจ</span>
                                )}
                              </div>
                              <div>
                                <strong>HCV:</strong>{' '}
                                {item.hcvResult === 'positive' ? (
                                  <span className="badge bg-danger">! บวก (Positive)</span>
                                ) : item.hcvResult === 'negative' ? (
                                  <span className="badge bg-success-subtle text-success border border-success-subtle">
                                    ✓ ลบ (Negative)
                                  </span>
                                ) : (
                                  <span className="text-muted">ไม่ได้ตรวจ</span>
                                )}
                              </div>
                              {item.hasPositive && (
                                <div className="text-danger fw-bold" style={{ fontSize: '.72rem' }}>
                                  ⚠️ ตามส่งต่อตรวจ Viral Load
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        <td style={{ maxWidth: 250 }}>
                          {item.hosxp?.ppCodes?.length > 0 ? (
                            <div>
                              <div className="d-flex flex-wrap gap-1 mb-1">
                                <span className="badge bg-light text-dark border" style={{ fontSize: '.72rem' }}>
                                  {item.hosxp.diagnosis} / {item.hosxp.pttype}
                                </span>
                                <span className="badge bg-light text-dark border" style={{ fontSize: '.72rem' }}>
                                  Lab {item.hosxp.labCodes.join(', ')}
                                </span>
                                <span className="badge bg-success-subtle text-success border border-success-subtle" style={{ fontSize: '.72rem' }}>
                                  {item.hosxp.estimatedPrice} บ.
                                </span>
                              </div>
                              <div className="d-flex flex-wrap gap-1 mb-1">
                                {item.hosxp.ppCodes.map((code) => (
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
                                  copyText(
                                    `hep:${item.personId}`,
                                    `Dx:${item.hosxp.diagnosis} Lab:${item.hosxp.labCodes.join(',')} Fee:${item.hosxp.feeCodes.join(',')} 1B:${item.hosxp.ppCodes.join(',')}`
                                  )
                                }
                              >
                                {copiedKey === `hep:${item.personId}` ? '✓ คัดลอกแล้ว' : '📋 คัดลอกชุดรหัส'}
                              </button>
                            </div>
                          ) : (
                            <span className="small text-muted">รอระบุแยก HBV/HCV</span>
                          )}
                        </td>

                        <td>
                          <span className={`badge border ${badgeClass}`}>
                            {HEP_QUEUE_STATUS_LABELS[item.queueStatus] || item.queueStatus}
                          </span>
                          {item.queueStatus === 'synced' && item.syncInfo?.source === 'lan_auto' && (
                            <span
                              className="badge bg-primary-subtle text-primary-emphasis border border-primary-subtle ms-1"
                              style={{ fontSize: '.7rem' }}
                            >
                              🤖 LAN นำเข้า
                            </span>
                          )}
                          {item.syncInfo?.hosxpVn && (
                            <div className="small text-success fw-semibold mt-1">
                              VN: {item.syncInfo.hosxpVn}
                            </div>
                          )}
                          {item.queueStatus === 'synced' &&
                            (item.syncInfo?.writtenViruses?.length > 0 ||
                              item.syncInfo?.skippedViruses?.length > 0) && (
                              <div className="d-flex flex-wrap gap-1 mt-1">
                                {item.syncInfo?.writtenViruses?.length > 0 && (
                                  <span
                                    className="badge bg-success-subtle text-success border border-success-subtle"
                                    style={{ fontSize: '.68rem' }}
                                  >
                                    เขียน: {item.syncInfo.writtenViruses.join(', ')}
                                  </span>
                                )}
                                {item.syncInfo?.skippedViruses?.length > 0 && (
                                  <span
                                    className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle"
                                    style={{ fontSize: '.68rem' }}
                                  >
                                    ข้ามเดิม: {item.syncInfo.skippedViruses.join(', ')}
                                  </span>
                                )}
                              </div>
                            )}
                          {item.queueStatus === 'synced' && item.closeInfo && (
                            <div className="mt-1">
                              {['written', 'manual_hosxp'].includes(item.closeInfo.state) ? (
                                <span
                                  className="badge bg-success-subtle text-success border border-success-subtle"
                                  style={{ fontSize: '.69rem' }}
                                >
                                  🔐 ปิดสิทธิ์แล้ว
                                  {item.closeInfo.authenCode
                                    ? ` • Authen: ${item.closeInfo.authenCode}`
                                    : ''}
                                </span>
                              ) : item.closeInfo.state === 'confirmed' ? (
                                <span
                                  className="badge bg-info-subtle text-info-emphasis border border-info-subtle"
                                  style={{ fontSize: '.69rem' }}
                                >
                                  🔐 ปิดสิทธิ์แล้ว (รอบันทึก Authen ลง HOSxP)
                                </span>
                              ) : item.closeInfo.state === 'reconcile' ? (
                                <span
                                  className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle"
                                  style={{ fontSize: '.69rem' }}
                                >
                                  ⚠️ รอตรวจผลปิดสิทธิ์ สปสช.
                                </span>
                              ) : (
                                <span
                                  className="badge bg-primary-subtle text-primary-emphasis border border-primary-subtle"
                                  style={{ fontSize: '.69rem' }}
                                >
                                  ⏳ อยู่ในคิวปิดสิทธิ์ สปสช.
                                </span>
                              )}
                            </div>
                          )}
                          {item.queueStatus === 'approved_for_lan' && (
                            <div className="text-muted mt-1" style={{ fontSize: '.72rem' }}>
                              อนุมัติโดย {item.syncInfo?.approvedBy || item.syncInfo?.syncedBy || '-'}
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
                            {canMutate && item.hasPositive && (
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-danger rounded-pill fw-semibold"
                                onClick={() => setReferralItem(item)}
                              >
                                📄 ออกใบนัด A4
                              </button>
                            )}
                            {canMutate && (
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-primary rounded-pill"
                                onClick={() => openEditModal(item)}
                              >
                                ✏️ ระบุ/แก้ผล B/C
                              </button>
                            )}
                            {canMutate &&
                              !item.isTempPerson &&
                              item.hasValidCid &&
                              !item.needsSplit &&
                              ['ready', 'needs_resync', 'lan_conflict'].includes(item.queueStatus) && (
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
            💻 คำสั่งรันตัวเชื่อม LAN HOSxP (ระยะที่ 2 &amp; ระยะที่ 3 ปิดสิทธิ์ สปสช.)
          </summary>
          <div className="mt-2 text-dark">
            <p className="mb-2 text-muted">
              1) กด <strong>🚀 อนุมัติส่ง LAN</strong> ให้รายชื่อที่ระบุผลแยก HBV / HCV แล้ว — ตัวรันอัตโนมัติบนเครื่อง LAN จะดูดส่งเข้า HOSxP ทุก 1 นาที (ตรวจประวัติเดิมตลอดชีพ หากมีตัวหนึ่งอยู่แล้วจะข้ามแล้วเขียนเฉพาะอีกตัว) &nbsp;|&nbsp;
              2) หลังตัวเชื่อมสร้าง VN แล้ว สามารถกด <strong>ปิดสิทธิ์ สปสช. (PG0060001)</strong> จากหน้าคัดกรอง HBV/HCV (ยอด 50 หรือ 100 บาทตามจริง) เมื่อติดตั้งตาราง <code>survey_hep_import_ledger</code> และ <code>survey_hep_close_ledger</code> แล้ว
            </p>
            <div className="mb-1 fw-semibold">ตรวจ Catalog และสิทธิ์อ่าน (Read-Only Preflight):</div>
            <pre className="bg-white border rounded p-2 mb-2" style={{ fontSize: '.75rem' }}>
              node scripts/hosxp-hep-preflight.cjs
            </pre>
            <div className="mb-1 fw-semibold">ทดสอบจับคู่คิวที่อนุมัติแล้วแบบไม่เขียนลง HOSxP (Dry-Run):</div>
            <pre className="bg-white border rounded p-2 mb-2" style={{ fontSize: '.75rem' }}>
              node scripts/hosxp-hep-import.cjs --all-approved --limit=5
            </pre>
            <div className="mb-1 fw-semibold">นำเข้าจริงรายบุคคล (ต้องตั้ง HOSXP_IMPORT_ENABLED=true และติดตั้ง ledger SQL แล้ว):</div>
            <pre className="bg-white border rounded p-2 mb-2" style={{ fontSize: '.75rem' }}>
              node scripts/hosxp-hep-import.cjs --person=&lt;person_id&gt; --write --confirm-hep-write
            </pre>
            <div className="mb-1 fw-semibold">นำเข้าจริงแบบจำกัดจำนวนรอบ (สูงสุด 20 คนต่อรอบ):</div>
            <pre className="bg-white border rounded p-2 mb-0" style={{ fontSize: '.75rem' }}>
              node scripts/hosxp-hep-import.cjs --all-approved --limit=5 --write --confirm-hep-write
            </pre>
          </div>
        </details>
      </div>

      {/* Inline Split HBV/HCV Edit Modal */}
      {referralItem && (
        <ScreeningReferralModal
          type="HEP"
          person={{
            personId: referralItem.personId,
            fullname: referralItem.fullname,
            age: referralItem.age,
            house: referralItem.house,
            moo: referralItem.moo,
            cid: referralItem.cid,
            screenDate: referralItem.screenDate,
            hbvResult: referralItem.hbvResult,
            hcvResult: referralItem.hcvResult,
          }}
          onClose={() => setReferralItem(null)}
        />
      )}
      {editingItem && (
        <div
          className="modal d-block"
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          style={{ background: 'rgba(15, 23, 42, 0.55)' }}
        >
          <div className="modal-dialog modal-dialog-centered">
            <form className="modal-content" onSubmit={submitEditDetail}>
              <div className="modal-header text-white" style={{ background: '#0e7490' }}>
                <h6 className="modal-title fw-bold">
                  🧬 ระบุ / แก้ไขผลแยก HBV &amp; HCV — {editingItem.fullname}
                </h6>
                <button
                  type="button"
                  className="btn-close btn-close-white"
                  aria-label="ปิด"
                  disabled={savingEdit}
                  onClick={() => setEditingItem(null)}
                />
              </div>
              <div className="modal-body">
                {editingItem.needsSplit && (
                  <div className="alert alert-warning py-2 px-3 small">
                    ข้อมูลเดิมบันทึกเป็น <strong>{editingItem.legacyResult || 'ตรวจแล้ว'}</strong> กรุณาเลือกผลแยกตามจริง (หากไม่ได้ตรวจตัวใดให้เลือก &ldquo;ไม่ได้ตรวจ&rdquo;)
                  </div>
                )}

                <div className="mb-3">
                  <label className="form-label fw-bold small">
                    ไวรัสตับอักเสบ B (HBsAg • Lab {HEP_HOSXP_MAPPING.hbv.labCode} •{' '}
                    {HEP_HOSXP_MAPPING.hbv.price} บ.)
                  </label>
                  <div className="btn-group btn-group-sm w-100" role="group">
                    {[
                      { val: '', label: 'ไม่ได้ตรวจ', cls: 'btn-secondary' },
                      { val: 'negative', label: '✓ ผลลบ (1B0101)', cls: 'btn-success' },
                      { val: 'positive', label: '! ผลบวก (1B0100)', cls: 'btn-danger' },
                    ].map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        disabled={savingEdit}
                        onClick={() => setEditHbv(opt.val)}
                        className={`btn fw-semibold ${
                          editHbv === opt.val ? opt.cls : 'btn-outline-secondary'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mb-3">
                  <label className="form-label fw-bold small">
                    ไวรัสตับอักเสบ C (Anti-HCV • Lab {HEP_HOSXP_MAPPING.hcv.labCode} •{' '}
                    {HEP_HOSXP_MAPPING.hcv.price} บ.)
                  </label>
                  <div className="btn-group btn-group-sm w-100" role="group">
                    {[
                      { val: '', label: 'ไม่ได้ตรวจ', cls: 'btn-secondary' },
                      { val: 'negative', label: '✓ ผลลบ (1B0111)', cls: 'btn-success' },
                      { val: 'positive', label: '! ผลบวก (1B0110)', cls: 'btn-danger' },
                    ].map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        disabled={savingEdit}
                        onClick={() => setEditHcv(opt.val)}
                        className={`btn fw-semibold ${
                          editHcv === opt.val ? opt.cls : 'btn-outline-secondary'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="row g-2 mb-3">
                  <div className="col-6">
                    <label htmlFor="hep-edit-date" className="form-label fw-bold small">
                      วันที่คัดกรอง
                    </label>
                    <input
                      id="hep-edit-date"
                      type="date"
                      max={todayBangkok()}
                      required
                      disabled={savingEdit}
                      className="form-control form-control-sm"
                      value={editDate}
                      onChange={(e) => setEditDate(e.target.value)}
                    />
                  </div>
                  <div className="col-6">
                    <label htmlFor="hep-edit-place" className="form-label fw-bold small">
                      สถานที่คัดกรอง
                    </label>
                    <select
                      id="hep-edit-place"
                      disabled={savingEdit}
                      className="form-select form-select-sm"
                      value={editPlace}
                      onChange={(e) => setEditPlace(Number(e.target.value) === 1 ? 1 : 2)}
                    >
                      <option value={2}>2 — นอกสถานบริการ</option>
                      <option value={1}>1 — ในสถานบริการ</option>
                    </select>
                  </div>
                </div>

                <div className="form-check mb-2">
                  <input
                    id="hep-edit-annual-vhv"
                    type="checkbox"
                    className="form-check-input"
                    disabled={savingEdit}
                    checked={editAllowAnnualRepeat}
                    onChange={(e) => setEditAllowAnnualRepeat(e.target.checked)}
                  />
                  <label htmlFor="hep-edit-annual-vhv" className="form-check-label small fw-semibold">
                    👩‍⚕️ อสม. / กลุ่มเสี่ยง (อนุญาตตรวจซ้ำได้ปีงบประมาณละ 1 ครั้ง)
                  </label>
                </div>

                <div className="mb-2">
                  <label htmlFor="hep-edit-note" className="form-label fw-bold small">
                    หมายเหตุ (ถ้ามี)
                  </label>
                  <input
                    id="hep-edit-note"
                    type="text"
                    maxLength={200}
                    disabled={savingEdit}
                    className="form-control form-control-sm"
                    placeholder="เช่น รณรงค์ชุมชน / นัดตรวจ Viral Load"
                    value={editNote}
                    onChange={(e) => setEditNote(e.target.value)}
                  />
                </div>

                {(editHbv || editHcv) && (
                  <div className="border rounded p-2 bg-light small">
                    <strong>ตัวอย่างชุดรหัส HOSxP:</strong> Dx {editPreview.diagnosis} | Lab{' '}
                    {editPreview.labCodes.join(', ')} | 1B: {editPreview.ppCodes.join(', ')} | ค่าบริการ{' '}
                    {editPreview.estimatedPrice} บาท
                  </div>
                )}

                {editError && (
                  <div className="alert alert-danger py-2 px-3 small mt-2 mb-0" role="alert">
                    {editError}
                  </div>
                )}
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary rounded-pill px-3"
                  disabled={savingEdit}
                  onClick={() => setEditingItem(null)}
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="btn btn-sm btn-success rounded-pill px-4 fw-bold"
                  disabled={savingEdit || (!editHbv && !editHcv)}
                >
                  {savingEdit ? 'กำลังบันทึก...' : '💾 บันทึกผลแยก B/C'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
