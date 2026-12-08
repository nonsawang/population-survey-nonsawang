'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  cleanCidDigits,
  buildVhvUsername,
  normalizeVhvName,
  parseMooList,
  buildVhvInviteMessage,
} from '@/lib/vhv-admin-utils.mjs';
import VhvSplitHousesModal from './VhvSplitHousesModal';
import VhvSyncCheckPanel from './VhvSyncCheckPanel';

export default function VhvManagementTab({ onChanged }) {
  const [vhvs, setVhvs] = useState([]);
  const [summary, setSummary] = useState({
    total: 0,
    active: 0,
    inactive: 0,
    lineLinked: 0,
    totalHouses: 0,
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('active');
  const [busyId, setBusyId] = useState('');
  const [notice, setNotice] = useState(null);
  const [copiedId, setCopiedId] = useState('');

  // Add / Edit Modal State
  const [formOpen, setFormOpen] = useState(false);
  const [editingVhv, setEditingVhv] = useState(null);
  const [formError, setFormError] = useState('');
  const [formSaving, setFormSaving] = useState(false);
  const [form, setForm] = useState({
    displayName: '',
    moo: '',
    cid: '',
    isActive: true,
  });

  // Offboard & Handover Wizard Modal State
  const [offboardVhv, setOffboardVhv] = useState(null);
  const [transferMode, setTransferMode] = useState('transfer_all');
  const [targetVhvId, setTargetVhvId] = useState('');
  const [offboardReason, setOffboardReason] = useState('');
  const [offboardError, setOffboardError] = useState('');
  const [offboardSaving, setOffboardSaving] = useState(false);

  // Phase 2: Split Houses Modal & Sync Check Panel State
  const [showSyncCheck, setShowSyncCheck] = useState(false);
  const [splitModalState, setSplitModalState] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await fetch('/api/admin/vhv', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'โหลดข้อมูล อสม. ไม่สำเร็จ');
      }
      setVhvs(Array.isArray(data.vhvs) ? data.vhvs : []);
      if (data.summary) setSummary(data.summary);
    } catch (err) {
      setLoadError(err.message || 'โหลดข้อมูล อสม. ไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredVhvs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vhvs.filter((v) => {
      if (statusFilter === 'active' && !v.is_active) return false;
      if (statusFilter === 'inactive' && v.is_active) return false;
      if (!q) return true;
      return (
        String(v.display_name || '').toLowerCase().includes(q) ||
        String(v.username || '').toLowerCase().includes(q) ||
        String(v.moo || '').toLowerCase().includes(q)
      );
    });
  }, [vhvs, search, statusFilter]);

  const activeCandidates = useMemo(() => {
    if (!offboardVhv) return [];
    const srcMoos = new Set(parseMooList(offboardVhv.moo));
    return vhvs
      .filter((v) => v.is_active && v.id !== offboardVhv.id)
      .map((v) => {
        const vMoos = parseMooList(v.moo);
        const sameMoo = vMoos.some((m) => srcMoos.has(m));
        return { ...v, sameMoo };
      })
      .sort((a, b) => {
        if (a.sameMoo !== b.sameMoo) return a.sameMoo ? -1 : 1;
        return String(a.display_name || '').localeCompare(String(b.display_name || ''), 'th');
      });
  }, [vhvs, offboardVhv]);

  const copyInviteText = async (v) => {
    const appUrl =
      typeof window !== 'undefined' ? `${window.location.origin}/login` : undefined;
    const text = buildVhvInviteMessage({
      displayName: v.display_name || v.displayName,
      username: v.username,
      moo: v.moo,
      appUrl,
    });
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopiedId(v.id || v.username);
        setTimeout(() => setCopiedId(''), 2500);
        return;
      }
    } catch {
      // Fallback below
    }
    if (typeof window !== 'undefined') {
      window.prompt('คัดลอกข้อความนี้ส่งให้ อสม. ใน LINE:', text);
    }
  };

  const openCreateModal = () => {
    setEditingVhv(null);
    setFormError('');
    setForm({ displayName: '', moo: '', cid: '', isActive: true });
    setFormOpen(true);
  };

  const openEditModal = (v) => {
    setEditingVhv(v);
    setFormError('');
    setForm({
      displayName: v.display_name || '',
      moo: v.moo || '',
      cid: '',
      isActive: v.is_active !== false,
    });
    setFormOpen(true);
  };

  const submitForm = async () => {
    if (formSaving) return;
    setFormError('');
    const displayName = normalizeVhvName(form.displayName);
    const moos = parseMooList(form.moo);
    const cid = cleanCidDigits(form.cid);

    if (!displayName) {
      setFormError('กรุณากรอกชื่อ-สกุลของ อสม.');
      return;
    }
    if (!moos.length) {
      setFormError('กรุณาระบุหมู่รับผิดชอบเป็นตัวเลขเท่านั้น (เช่น 1 หรือ 1,2)');
      return;
    }
    if (!editingVhv && cid.length !== 13) {
      setFormError('กรุณากรอกเลขบัตรประชาชนของ อสม. ให้ครบ 13 หลัก');
      return;
    }
    if (editingVhv && cid && cid.length !== 13) {
      setFormError('หากต้องการเปลี่ยนรหัสผ่าน/เลขบัตร กรุณากรอกให้ครบ 13 หลัก');
      return;
    }

    setFormSaving(true);
    try {
      const res = await fetch('/api/admin/vhv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_vhv',
          id: editingVhv?.id || null,
          displayName,
          moo: moos.join(','),
          cid,
          isActive: form.isActive,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'บันทึกข้อมูล อสม. ไม่สำเร็จ');
      }
      setFormOpen(false);
      setNotice({
        type: 'success',
        text: editingVhv
          ? `บันทึกการแก้ไข อสม. ${data.displayName} เรียบร้อย${
              data.renamedPopulationCount > 0
                ? ` (ซิงก์ชื่อในฐานประชากร ${data.renamedPopulationCount} คน)`
                : ''
            }`
          : `เพิ่ม อสม. ใหม่ "${data.displayName}" (${data.username}) และซิงก์เข้า Dropdown เรียบร้อย`,
        inviteVhv: !editingVhv
          ? {
              id: data.id,
              display_name: data.displayName,
              username: data.username,
              moo: data.moo,
            }
          : null,
      });
      await loadData();
      if (onChanged) onChanged();
    } catch (err) {
      setFormError(err.message || 'บันทึกข้อมูล อสม. ไม่สำเร็จ');
    } finally {
      setFormSaving(false);
    }
  };

  const openOffboardWizard = (v) => {
    const srcMoos = new Set(parseMooList(v.moo));
    const candidates = vhvs
      .filter((x) => x.is_active && x.id !== v.id)
      .sort((a, b) => {
        const aSame = parseMooList(a.moo).some((m) => srcMoos.has(m));
        const bSame = parseMooList(b.moo).some((m) => srcMoos.has(m));
        if (aSame !== bSame) return aSame ? -1 : 1;
        return String(a.display_name || '').localeCompare(String(b.display_name || ''), 'th');
      });

    setOffboardVhv(v);
    setTransferMode(v.house_count > 0 && candidates.length > 0 ? 'transfer_all' : 'unassign_only');
    setTargetVhvId(candidates[0]?.id || '');
    setOffboardReason('');
    setOffboardError('');
  };

  const submitOffboard = async () => {
    if (!offboardVhv || offboardSaving) return;
    setOffboardError('');
    if (transferMode === 'split') {
      const sourceVhv = offboardVhv;
      const initialReason = offboardReason.trim();
      setOffboardVhv(null);
      setSplitModalState({ sourceVhv, mode: 'offboard', initialReason });
      return;
    }
    if (transferMode === 'transfer_all' && !targetVhvId) {
      setOffboardError('กรุณาเลือก อสม. คนใหม่ที่จะรับโอนบ้าน');
      return;
    }

    setOffboardSaving(true);
    try {
      const res = await fetch('/api/admin/vhv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'offboard_vhv',
          vhvId: offboardVhv.id,
          transferMode,
          targetVhvId: transferMode === 'transfer_all' ? targetVhvId : null,
          reason: offboardReason.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'ถอดถอน อสม. ไม่สำเร็จ');
      }
      const oldName = offboardVhv.display_name;
      setOffboardVhv(null);
      setNotice({
        type: 'success',
        text:
          transferMode === 'transfer_all'
            ? `ถอดถอน อสม. "${oldName}" เรียบร้อย — โอนบ้าน ${data.transferredHouses} หลัง (${data.transferredPersons} คน) ให้ "${data.targetVhvName}", ลบจาก Dropdown และล้างการผูก LINE แล้ว`
            : `ถอดถอน อสม. "${oldName}" เรียบร้อย — ลบจาก Dropdown, ปิดสิทธิ์เข้าใช้ และล้างการผูก LINE แล้ว`,
      });
      await loadData();
      if (onChanged) onChanged();
    } catch (err) {
      setOffboardError(err.message || 'ถอดถอน อสม. ไม่สำเร็จ');
    } finally {
      setOffboardSaving(false);
    }
  };

  const handleUnlinkLine = async (v) => {
    if (busyId) return;
    if (
      typeof window !== 'undefined' &&
      !window.confirm(
        `ต้องการยกเลิกการผูก LINE ของ "${v.display_name}" (${v.username}) ใช่หรือไม่?\n(ระบบจะตัดเซสชันเดิมเพื่อให้ไปผูก LINE เครื่องใหม่ได้ทันที)`
      )
    ) {
      return;
    }
    setBusyId(v.id);
    try {
      const res = await fetch('/api/admin/vhv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'unlink_line', vhvId: v.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'ยกเลิกผูก LINE ไม่สำเร็จ');
      setNotice({
        type: 'success',
        text: `ยกเลิกการผูก LINE ของ "${v.display_name}" และตัดเซสชันเดิมแล้ว`,
      });
      await loadData();
    } catch (err) {
      setNotice({ type: 'danger', text: err.message || 'ยกเลิกผูก LINE ไม่สำเร็จ' });
    } finally {
      setBusyId('');
    }
  };

  const handleReactivate = async (v) => {
    if (busyId) return;
    if (
      typeof window !== 'undefined' &&
      !window.confirm(
        `ต้องการเปิดใช้งานบัญชี อสม. "${v.display_name}" (${v.username}) หมู่ ${v.moo || '-'} กลับมาอีกครั้งใช่หรือไม่?`
      )
    ) {
      return;
    }
    setBusyId(v.id);
    try {
      const res = await fetch('/api/admin/vhv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reactivate_vhv', vhvId: v.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'เปิดใช้งาน อสม. ไม่สำเร็จ');
      setNotice({
        type: 'success',
        text: `เปิดใช้งานบัญชี "${v.display_name}" และเพิ่มเข้า Dropdown เรียบร้อยแล้ว`,
      });
      await loadData();
      if (onChanged) onChanged();
    } catch (err) {
      setNotice({ type: 'danger', text: err.message || 'เปิดใช้งาน อสม. ไม่สำเร็จ' });
    } finally {
      setBusyId('');
    }
  };

  const previewUsername = !editingVhv ? buildVhvUsername(form.cid) : '';
  const nameWillChange =
    Boolean(editingVhv) &&
    normalizeVhvName(form.displayName) !== '' &&
    normalizeVhvName(form.displayName) !== normalizeVhvName(editingVhv.display_name);

  return (
    <div className="fade-in">
      {/* Summary Cards */}
      <div className="row g-2 mb-3">
        {[
          { label: 'อสม. ใช้งานอยู่', value: summary.active, color: 'text-success', icon: 'user-check' },
          { label: 'ถอดถอน / ปิด', value: summary.inactive, color: 'text-secondary', icon: 'user-slash' },
          { label: 'ผูก LINE แล้ว', value: summary.lineLinked, color: 'text-primary', icon: 'comment-dots' },
          { label: 'บ้านที่ดูแลรวม', value: summary.totalHouses, color: 'text-info', icon: 'house-user' },
        ].map((item) => (
          <div className="col-6 col-md-3" key={item.label}>
            <div className="bg-white rounded-3 p-3 shadow-sm text-center border">
              <div className={`h4 fw-bold mb-0 ${item.color}`}>
                {Number(item.value || 0).toLocaleString('th-TH')}
              </div>
              <div className="small text-muted mt-1">
                <i className={`fa-solid fa-${item.icon} me-1`} />
                {item.label}
              </div>
            </div>
          </div>
        ))}
      </div>

      {notice && (
        <div
          role="status"
          className={`alert alert-${notice.type || 'info'} d-flex flex-wrap justify-content-between align-items-center gap-2 py-2 px-3 shadow-sm`}
        >
          <div className="small fw-semibold">{notice.text}</div>
          <div className="d-flex align-items-center gap-2">
            {notice.inviteVhv && (
              <button
                type="button"
                className="btn btn-sm btn-success rounded-pill fw-semibold"
                onClick={() => copyInviteText(notice.inviteVhv)}
              >
                <i className="fa-regular fa-copy me-1" />
                {copiedId === (notice.inviteVhv.id || notice.inviteVhv.username)
                  ? 'คัดลอกข้อความแล้ว!'
                  : 'คัดลอกข้อความส่ง อสม. ในไลน์'}
              </button>
            )}
            <button
              type="button"
              className="btn-close btn-sm"
              aria-label="ปิด"
              onClick={() => setNotice(null)}
            />
          </div>
        </div>
      )}

      {/* Toolbar */}
      <div className="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
        <div className="d-flex align-items-center gap-2 flex-wrap">
          <input
            type="text"
            className="form-control form-control-sm"
            style={{ width: 230, borderRadius: 10 }}
            placeholder="🔍 ค้นหาชื่อ / username / หมู่"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="btn-group btn-group-sm" role="group" aria-label="ตัวกรองสถานะ อสม.">
            {[
              { k: 'active', label: `ใช้งาน (${summary.active})` },
              { k: 'all', label: `ทั้งหมด (${summary.total})` },
              { k: 'inactive', label: `ถอดถอน (${summary.inactive})` },
            ].map((opt) => (
              <button
                key={opt.k}
                type="button"
                className={`btn ${
                  statusFilter === opt.k ? 'btn-primary' : 'btn-outline-secondary'
                }`}
                onClick={() => setStatusFilter(opt.k)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="d-flex align-items-center gap-2 flex-wrap">
          <button
            type="button"
            className={`btn btn-sm rounded-pill fw-semibold ${
              showSyncCheck ? 'btn-info text-dark' : 'btn-outline-info text-dark'
            }`}
            onClick={() => setShowSyncCheck((prev) => !prev)}
          >
            🩺 ตรวจสุขภาพชื่อ อสม. (Sync Check)
          </button>
          <button
            type="button"
            className="btn btn-sm btn-outline-secondary rounded-pill"
            onClick={loadData}
            disabled={loading}
          >
            <i className="fa-solid fa-rotate me-1" />
            รีเฟรช
          </button>
          <button
            type="button"
            className="btn btn-sm btn-success rounded-pill fw-bold px-3"
            onClick={openCreateModal}
          >
            <i className="fa-solid fa-user-plus me-1" />
            เพิ่ม อสม. ใหม่
          </button>
        </div>
      </div>

      {/* Sync Check Panel */}
      {showSyncCheck && (
        <VhvSyncCheckPanel
          onClose={() => setShowSyncCheck(false)}
          onFixed={async (msg) => {
            if (msg) setNotice({ type: 'success', text: msg });
            await loadData();
            if (onChanged) onChanged();
          }}
        />
      )}

      {/* Table */}
      <div className="card shadow-sm border-0" style={{ borderRadius: 14, overflow: 'hidden' }}>
        {loading ? (
          <div className="text-center py-5 text-muted">
            <span className="spinner-border spinner-border-sm me-2 text-primary" />
            กำลังโหลดข้อมูล อสม. และจำนวนบ้านที่รับผิดชอบ...
          </div>
        ) : loadError ? (
          <div className="p-4 text-center text-danger">
            <div className="mb-2">⚠️ {loadError}</div>
            <button type="button" className="btn btn-sm btn-outline-primary rounded-pill" onClick={loadData}>
              ลองใหม่
            </button>
          </div>
        ) : filteredVhvs.length === 0 ? (
          <div className="text-center py-5 text-muted">ไม่พบรายชื่อ อสม. ตามเงื่อนไขที่เลือก</div>
        ) : (
          <div className="table-responsive">
            <table className="table table-hover align-middle mb-0">
              <thead className="table-light">
                <tr>
                  <th>ชื่อ-สกุล</th>
                  <th>บัญชี / หมู่</th>
                  <th>ภาระงานที่ดูแล</th>
                  <th>LINE</th>
                  <th>สถานะ</th>
                  <th className="text-end">จัดการ</th>
                </tr>
              </thead>
              <tbody>
                {filteredVhvs.map((v) => (
                  <tr key={v.id} className={!v.is_active ? 'table-light text-muted' : ''}>
                    <td>
                      <div className="fw-bold">{v.display_name || '-'}</div>
                      {v.is_active && !v.in_vhv_data && (
                        <span className="badge bg-warning text-dark mt-1" style={{ fontSize: '.72rem' }}>
                          ยังไม่ซิงก์ Dropdown — กดแก้ไขแล้วบันทึกเพื่อซิงก์
                        </span>
                      )}
                    </td>
                    <td>
                      <div>
                        <code className="text-primary">{v.username}</code>
                      </div>
                      <span className="badge bg-light text-dark border mt-1">
                        หมู่ {v.moo || 'ไม่ระบุ'}
                      </span>
                    </td>
                    <td>
                      <div className="fw-semibold">
                        {v.house_count} หลัง / {v.person_count} คน
                      </div>
                      {v.pending_transfers > 0 && (
                        <span className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle mt-1">
                          มีคำขอย้ายบ้านค้าง {v.pending_transfers} รายการ
                        </span>
                      )}
                    </td>
                    <td>
                      {v.line_linked ? (
                        <div className="d-flex align-items-center gap-1 flex-wrap">
                          <span className="badge bg-success-subtle text-success border border-success-subtle">
                            ผูก LINE แล้ว
                          </span>
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-warning text-dark py-0 px-2 rounded-pill"
                            style={{ fontSize: '.75rem' }}
                            disabled={busyId === v.id}
                            onClick={() => handleUnlinkLine(v)}
                            title="ล้างการผูก LINE เพื่อให้ผูกเครื่องใหม่"
                          >
                            🔓 ยกเลิกผูก
                          </button>
                        </div>
                      ) : (
                        <span className="small text-muted">ยังไม่ผูก</span>
                      )}
                    </td>
                    <td>
                      <span className={`badge ${v.is_active ? 'bg-success' : 'bg-secondary'}`}>
                        {v.is_active ? 'ใช้งาน' : 'ถอดถอนแล้ว'}
                      </span>
                    </td>
                    <td className="text-end">
                      <div className="d-inline-flex gap-1 flex-wrap justify-content-end">
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-primary rounded-pill"
                          onClick={() => openEditModal(v)}
                          title="แก้ไขข้อมูล / ซิงก์ชื่อ"
                        >
                          ✏️ แก้ไข
                        </button>
                        {v.house_count > 0 && (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-info text-dark rounded-pill"
                            onClick={() =>
                              setSplitModalState({
                                sourceVhv: v,
                                mode: 'reassign',
                                initialReason: '',
                              })
                            }
                            title="เลือกแบ่งโอนบ้านบางหลังให้ อสม. อื่น"
                          >
                            🏘️ แบ่งโอนบ้าน
                          </button>
                        )}
                        {v.is_active && (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-secondary rounded-pill"
                            onClick={() => copyInviteText(v)}
                            title="คัดลอกข้อความวิธีเข้าใช้ส่งใน LINE"
                          >
                            {copiedId === v.id ? '✓ คัดลอกแล้ว' : '📋 คัดลอก'}
                          </button>
                        )}
                        {v.is_active ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-danger rounded-pill"
                            onClick={() => openOffboardWizard(v)}
                            title="ถอดถอน อสม. เก่า และโอนบ้านให้ อสม. ใหม่"
                          >
                            🔄 ถอดถอน / โอนงาน
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-success rounded-pill"
                            disabled={busyId === v.id}
                            onClick={() => handleReactivate(v)}
                          >
                            ♻️ เปิดใช้งาน
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit VHV Modal */}
      {formOpen && (
        <div
          className="modal fade show d-block"
          style={{ background: 'rgba(0,0,0,.5)', overflowY: 'auto' }}
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content border-0 shadow-lg" style={{ borderRadius: 16, overflow: 'hidden' }}>
              <div className="modal-header text-white" style={{ background: 'var(--primary)' }}>
                <h5 className="modal-title fw-bold">
                  <i className={`fa-solid fa-${editingVhv ? 'user-pen' : 'user-plus'} me-2`} />
                  {editingVhv ? 'แก้ไขข้อมูล อสม.' : 'เพิ่ม อสม. ใหม่ (ซิงก์บัญชี + Dropdown)'}
                </h5>
                <button
                  type="button"
                  className="btn-close btn-close-white"
                  onClick={() => setFormOpen(false)}
                />
              </div>
              <div className="modal-body p-4">
                {formError && (
                  <div role="alert" className="alert alert-danger py-2 px-3 small fw-semibold mb-3">
                    ⚠️ {formError}
                  </div>
                )}

                <div className="mb-3">
                  <label className="small fw-bold">ชื่อ-สกุล อสม. *</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="เช่น นางสมศรี ใจดี"
                    value={form.displayName}
                    onChange={(e) => {
                      setFormError('');
                      setForm((f) => ({ ...f, displayName: e.target.value }));
                    }}
                  />
                </div>

                {nameWillChange && (
                  <div className="alert alert-info py-2 px-3 small mb-3">
                    ℹ️ เมื่อเปลี่ยนชื่อจาก <strong>{editingVhv.display_name}</strong> เป็น{' '}
                    <strong>{normalizeVhvName(form.displayName)}</strong> ระบบจะอัปเดตทั้งบัญชี, Dropdown (
                    <code>vhv_data</code>) และบ้านที่ดูแลอยู่ <strong>{editingVhv.house_count} หลัง</strong>{' '}
                    พร้อมกันอัตโนมัติ
                  </div>
                )}

                <div className="mb-3">
                  <label className="small fw-bold">
                    หมู่รับผิดชอบ * <span className="text-muted fw-normal">(ตัวเลข เช่น 1 หรือ 1,2)</span>
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="เช่น 1 หรือ 1,2"
                    value={form.moo}
                    onChange={(e) => {
                      setFormError('');
                      setForm((f) => ({ ...f, moo: e.target.value }));
                    }}
                  />
                </div>

                <div className="mb-3">
                  <label className="small fw-bold">
                    เลขบัตรประชาชน 13 หลัก{' '}
                    {editingVhv ? '(เว้นว่างถ้าไม่เปลี่ยนรหัสผ่าน)' : '* (ใช้เป็นรหัสผ่านเริ่มต้น)'}
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={13}
                    className="form-control"
                    placeholder="กรอกเลขบัตรประชาชน 13 หลัก"
                    value={form.cid}
                    onChange={(e) => {
                      setFormError('');
                      setForm((f) => ({ ...f, cid: cleanCidDigits(e.target.value) }));
                    }}
                  />
                  <div className="small text-muted mt-1">
                    {editingVhv ? (
                      <>
                        Username ปัจจุบัน: <code className="text-primary">{editingVhv.username}</code>
                      </>
                    ) : (
                      <>
                        Username ที่ระบบจะสร้างให้อัตโนมัติ:{' '}
                        <code className="fw-bold text-primary">
                          {previewUsername || 'vhv + เลขบัตร 6 หลักท้าย'}
                        </code>
                      </>
                    )}
                  </div>
                </div>
              </div>
              <div className="modal-footer bg-light">
                <button
                  type="button"
                  className="btn btn-outline-secondary rounded-pill"
                  onClick={() => setFormOpen(false)}
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  className="btn btn-primary fw-bold rounded-pill px-4"
                  disabled={formSaving}
                  onClick={submitForm}
                >
                  <i className="fa-solid fa-save me-1" />
                  {formSaving ? 'กำลังบันทึกและซิงก์...' : 'บันทึก'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Offboard & Handover Wizard Modal */}
      {offboardVhv && (
        <div
          className="modal fade show d-block"
          style={{ background: 'rgba(0,0,0,.55)', overflowY: 'auto' }}
        >
          <div className="modal-dialog modal-dialog-centered modal-lg">
            <div className="modal-content border-0 shadow-lg" style={{ borderRadius: 16, overflow: 'hidden' }}>
              <div className="modal-header bg-danger text-white">
                <h5 className="modal-title fw-bold">
                  <i className="fa-solid fa-people-arrows me-2" />
                  ถอดถอน อสม. เก่า &amp; โอนงานรับผิดชอบ
                </h5>
                <button
                  type="button"
                  className="btn-close btn-close-white"
                  onClick={() => setOffboardVhv(null)}
                />
              </div>
              <div className="modal-body p-4">
                {offboardError && (
                  <div role="alert" className="alert alert-danger py-2 px-3 small fw-semibold mb-3">
                    ⚠️ {offboardError}
                  </div>
                )}

                {/* Outgoing summary */}
                <div className="p-3 rounded-3 bg-light border mb-3">
                  <div className="small text-muted mb-1">อสม. ที่กำลังจะถอดถอน</div>
                  <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
                    <div>
                      <strong className="fs-6">{offboardVhv.display_name}</strong>{' '}
                      <code className="text-primary">{offboardVhv.username}</code>
                      <span className="badge bg-white text-dark border ms-2">
                        หมู่ {offboardVhv.moo || '-'}
                      </span>
                    </div>
                    <div className="badge bg-primary-subtle text-primary border border-primary-subtle fs-6">
                      ดูแลอยู่ {offboardVhv.house_count} หลัง / {offboardVhv.person_count} คน
                    </div>
                  </div>
                  {offboardVhv.pending_transfers > 0 && (
                    <div className="small text-warning-emphasis mt-2 fw-semibold">
                      ⚠️ พบคำขอโอนบ้านค้างอยู่ {offboardVhv.pending_transfers} รายการที่เกี่ยวข้องกับ อสม. นี้
                    </div>
                  )}
                </div>

                {/* Step 2: Transfer Mode */}
                <div className="mb-3">
                  <label className="small fw-bold d-block mb-2">วิธีจัดการบ้านที่ อสม. คนนี้ดูแลอยู่</label>
                  <div className="form-check p-3 rounded-3 border mb-2">
                    <input
                      className="form-check-input"
                      type="radio"
                      name="offboardMode"
                      id="modeTransferAll"
                      checked={transferMode === 'transfer_all'}
                      disabled={activeCandidates.length === 0}
                      onChange={() => setTransferMode('transfer_all')}
                    />
                    <label className="form-check-label fw-bold" htmlFor="modeTransferAll">
                      โอนบ้านทั้งหมดให้ อสม. คนใหม่ (แนะนำ)
                    </label>
                    {transferMode === 'transfer_all' && (
                      <div className="mt-2">
                        <select
                          className="form-select"
                          value={targetVhvId}
                          onChange={(e) => setTargetVhvId(e.target.value)}
                        >
                          <option value="">-- เลือก อสม. ผู้รับช่วงต่อ --</option>
                          {activeCandidates.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.sameMoo ? '★ (หมู่เดียวกัน) ' : ''}
                              {c.display_name} • หมู่ {c.moo || '-'} (ดูแล {c.house_count} หลัง)
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    {activeCandidates.length === 0 && (
                      <div className="small text-danger mt-1">
                        ยังไม่มี อสม. คนอื่นที่เปิดใช้งานอยู่ (ให้เพิ่ม อสม. ใหม่ก่อน หรือเลือกยังไม่โอนด้านล่าง)
                      </div>
                    )}
                  </div>

                  <div className="form-check p-3 rounded-3 border mb-2">
                    <input
                      className="form-check-input"
                      type="radio"
                      name="offboardMode"
                      id="modeSplit"
                      checked={transferMode === 'split'}
                      disabled={activeCandidates.length === 0 || offboardVhv.house_count === 0}
                      onChange={() => setTransferMode('split')}
                    />
                    <label className="form-check-label fw-bold" htmlFor="modeSplit">
                      แบ่งโอนรายหลัง (เลือกโอนให้ อสม. หลายคน)
                    </label>
                    {transferMode === 'split' && (
                      <div className="small text-primary mt-1">
                        กดปุ่ม "ถัดไป: เลือกบ้านที่จะแบ่งโอน" ด้านล่าง เพื่อติ๊กเลือกบ้านโอนให้ อสม. แต่ละคน
                      </div>
                    )}
                  </div>

                  <div className="form-check p-3 rounded-3 border">
                    <input
                      className="form-check-input"
                      type="radio"
                      name="offboardMode"
                      id="modeUnassignOnly"
                      checked={transferMode === 'unassign_only'}
                      onChange={() => setTransferMode('unassign_only')}
                    />
                    <label className="form-check-label fw-bold" htmlFor="modeUnassignOnly">
                      ถอดถอนโดยยังไม่โอนบ้าน
                    </label>
                    {transferMode === 'unassign_only' && offboardVhv.house_count > 0 && (
                      <div className="small text-warning-emphasis mt-1">
                        ⚠️ บ้าน {offboardVhv.house_count} หลังจะยังค้างชื่อ "{offboardVhv.display_name}" ไว้ในระบบ
                        จนกว่าจะมี อสม. ใหม่มารับช่วงต่อ
                      </div>
                    )}
                  </div>
                </div>

                <div className="mb-3">
                  <label className="small fw-bold">เหตุผล (ไม่บังคับ — บันทึกไว้ใน Audit Log)</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="เช่น ลาออก, เกษียณอายุ, ย้ายไปหมู่บ้านอื่น"
                    value={offboardReason}
                    onChange={(e) => setOffboardReason(e.target.value)}
                  />
                </div>

                <div className="alert alert-secondary small mb-0">
                  <div className="fw-bold mb-1">สิ่งที่ระบบจะทำให้อัตโนมัติเมื่อกดยืนยัน:</div>
                  <ul className="mb-0 ps-3">
                    {transferMode === 'transfer_all' && (
                      <li>โอนบ้านทั้งหมดไปให้ อสม. ผู้รับช่วงต่อทันที</li>
                    )}
                    {transferMode === 'split' && (
                      <li>เปิดตารางรายหลังให้แบ่งโอนไปยัง อสม. หลายคนก่อนถอดถอน</li>
                    )}
                    <li>ลบชื่อออกจาก Dropdown ในหน้าสำรวจและระบบโอนบ้าน (<code>vhv_data</code>)</li>
                    <li>ปิดสิทธิ์การเข้าสู่ระบบ + ตัดเซสชันที่ล็อกอินค้าง + ยกเลิกการผูก LINE</li>
                    <li>เก็บประวัติการสำรวจเดิมของ อสม. เก่าไว้ครบถ้วน (ไม่ลบประวัติทิ้ง)</li>
                  </ul>
                </div>
              </div>
              <div className="modal-footer bg-light">
                <button
                  type="button"
                  className="btn btn-outline-secondary rounded-pill"
                  onClick={() => setOffboardVhv(null)}
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  className={`btn fw-bold rounded-pill px-4 ${
                    transferMode === 'split' ? 'btn-primary' : 'btn-danger'
                  }`}
                  disabled={offboardSaving || (transferMode === 'transfer_all' && !targetVhvId)}
                  onClick={submitOffboard}
                >
                  <i className={`fa-solid fa-${transferMode === 'split' ? 'arrow-right' : 'user-check'} me-1`} />
                  {offboardSaving
                    ? 'กำลังดำเนินการ...'
                    : transferMode === 'split'
                      ? 'ถัดไป: เลือกบ้านที่จะแบ่งโอน →'
                      : 'ยืนยันถอดถอน / โอนงาน'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Split Houses Modal (Standalone Reassign or Offboard Split) */}
      {splitModalState && (
        <VhvSplitHousesModal
          sourceVhv={splitModalState.sourceVhv}
          activeVhvs={vhvs.filter((x) => x.is_active)}
          mode={splitModalState.mode}
          initialReason={splitModalState.initialReason}
          onClose={() => setSplitModalState(null)}
          onCompleted={async ({ message }) => {
            setSplitModalState(null);
            setNotice({ type: 'success', text: message });
            await loadData();
            if (onChanged) onChanged();
          }}
        />
      )}
    </div>
  );
}
