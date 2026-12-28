'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { VALID_MOOS } from '@/lib/utils';
import {
  HOSXP_OCCUPATION_PRESETS,
  HOSXP_PTTYPE_PRESETS,
  HOSXP_SEX_OPTIONS,
  HOSXP_TYPE_AREA_OPTIONS,
  normalizeMoo,
} from '@/lib/hosxp-new-person.mjs';
import RegisterScreeningPerson from './RegisterScreeningPerson';
import ModalShell from './survey/ModalShell';

const STATUS_META = {
  draft: { cls: 'bg-secondary-subtle text-secondary-emphasis border', label: 'รอตรวจอนุมัติ' },
  approved: { cls: 'bg-primary-subtle text-primary border border-primary-subtle', label: 'อนุมัติแล้ว • รอ LAN ออก HN' },
  synced: { cls: 'bg-success-subtle text-success border border-success-subtle', label: 'ออก HN / ผูก HOSxP แล้ว' },
  failed: { cls: 'bg-danger-subtle text-danger border border-danger-subtle', label: 'ส่งไม่สำเร็จ / ตรวจแก้' },
};

export default function NewPersonHosxpQueue({ user }) {
  const [counts, setCounts] = useState({
    total: 0,
    ready: 0,
    needsFix: 0,
    newHouseWarning: 0,
    approved: 0,
    synced: 0,
    failed: 0,
  });
  const [items, setItems] = useState([]);
  const [owners, setOwners] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState('');

  // Filters
  const [statusFilter, setStatusFilter] = useState('all');
  const [mooFilter, setMooFilter] = useState('');
  const [search, setSearch] = useState('');

  // Modals
  const [registerOpen, setRegisterOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [editForm, setEditForm] = useState({});
  const [savingEdit, setSavingEdit] = useState(false);

  // Per-row hybrid confirmation checkboxes
  const [confirmNewHouseMap, setConfirmNewHouseMap] = useState({});

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        action: 'queue',
        status: statusFilter,
        moo: mooFilter,
        q: search.trim(),
      });
      const res = await fetch(`/api/hosxp-new-person?${qs.toString()}`, {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'โหลดคิวขึ้นทะเบียนไม่สำเร็จ');
      }
      setCounts(data.counts || {});
      setItems(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      setError(err?.message || 'โหลดคิวขึ้นทะเบียนไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, mooFilter, search]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  useEffect(() => {
    supabase
      .from('vhv_data')
      .select('name,moo')
      .limit(1000)
      .then(({ data }) => {
        if (Array.isArray(data)) setOwners(data);
      });
  }, []);

  const openEdit = (item, presetHouse = null) => {
    setEditing(item);
    setEditForm({
      title: item.title,
      fname: item.fname,
      lname: item.lname,
      birthDate: item.birthDate ? String(item.birthDate).slice(0, 10) : '',
      sex: item.profile?.sex || '1',
      residencyType: item.profile?.residencyType || '3',
      pttype: item.profile?.pttype || '89',
      hospmain: item.profile?.hospmain || '',
      occupation: item.profile?.occupation || '001',
      moo: normalizeMoo(item.moo),
      house: presetHouse ?? item.house,
      vhv: item.vhv === '-' ? '' : item.vhv,
      allowCreateNewHouse: Boolean(item.profile?.allowCreateNewHouse),
    });
  };

  const saveEdit = async () => {
    if (!editing || savingEdit) return;
    setSavingEdit(true);
    setError('');
    try {
      const res = await fetch('/api/hosxp-new-person', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_profile',
          personId: editing.personId,
          ...editForm,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'บันทึกการแก้ไขไม่สำเร็จ');
      }
      setEditing(null);
      setNotice(`อัปเดตข้อมูล ${editForm.fname} ${editForm.lname} เรียบร้อยแล้ว`);
      loadQueue();
    } catch (err) {
      setError(err?.message || 'บันทึกการแก้ไขไม่สำเร็จ');
    } finally {
      setSavingEdit(false);
    }
  };

  const applyHouseTypoFix = async (item, targetHouse) => {
    setBusyId(item.personId);
    setError('');
    try {
      const res = await fetch('/api/hosxp-new-person', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_profile',
          personId: item.personId,
          ...item.profile,
          moo: item.moo,
          house: targetHouse,
          vhv: item.vhv,
          allowCreateNewHouse: false,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'เปลี่ยนเลขที่บ้านไม่สำเร็จ');
      }
      setNotice(`แก้บ้านเลขที่ของ ${item.name} เป็น "${targetHouse}" แล้ว`);
      loadQueue();
    } catch (err) {
      setError(err?.message || 'เปลี่ยนเลขที่บ้านไม่สำเร็จ');
    } finally {
      setBusyId('');
    }
  };

  const approveItem = async (item) => {
    const allowNewHouse = Boolean(
      confirmNewHouseMap[item.personId] ?? item.profile?.allowCreateNewHouse
    );
    setBusyId(item.personId);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/hosxp-new-person', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'approve',
          personId: item.personId,
          ...item.profile,
          allowCreateNewHouse: allowNewHouse,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'อนุมัติไม่สำเร็จ');
      }
      setNotice(`อนุมัติ ${item.name} เข้าคิวรอ LAN ออก HN เรียบร้อยแล้ว`);
      loadQueue();
    } catch (err) {
      setError(err?.message || 'อนุมัติไม่สำเร็จ');
    } finally {
      setBusyId('');
    }
  };

  const cancelApproval = async (item) => {
    setBusyId(item.personId);
    setError('');
    try {
      const res = await fetch('/api/hosxp-new-person', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel_approval', personId: item.personId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) throw new Error(data?.error || 'ยกเลิกคิวไม่สำเร็จ');
      setNotice(`คืนสถานะ ${item.name} กลับเป็นรอตรวจอนุมัติแล้ว`);
      loadQueue();
    } catch (err) {
      setError(err?.message || 'ยกเลิกคิวไม่สำเร็จ');
    } finally {
      setBusyId('');
    }
  };

  const isStaff = ['staff', 'admin'].includes(user?.role);

  return (
    <section aria-label="คิวขึ้นทะเบียนคนใหม่และออก HN ใน HOSxP">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h2 className="h4 fw-bold mb-1">คิวขึ้นทะเบียนบุคคลใหม่ (ออก HN &amp; บัญชี 1 HOSxP)</h2>
          <p className="small text-muted mb-0">
            ตรวจสอบรายชื่อ <code>P-...</code> ตามมาตรฐาน <strong>HN 0027461</strong> (`PCU-HN` + `ptcardno` + `person`) — ระบบใช้กติกา<strong>แบบผสม</strong>: บ้านใหม่ที่ยังไม่มีใน HOSxP จะเตือนพร้อมบ้านใกล้เคียงก่อน เว้นแต่เจ้าหน้าที่ติ๊กยืนยันว่าเป็นบ้านปลูกใหม่จริง
          </p>
        </div>
        <div className="d-flex gap-2">
          {isStaff && (
            <button
              type="button"
              className="btn btn-success btn-sm fw-bold px-3"
              onClick={() => setRegisterOpen(true)}
            >
              ➕ เพิ่มบุคคลใหม่
            </button>
          )}
          <button
            type="button"
            className="btn btn-outline-primary btn-sm"
            disabled={loading}
            onClick={loadQueue}
          >
            {loading ? 'กำลังโหลด…' : '🔄 รีเฟรช'}
          </button>
        </div>
      </div>

      {/* Metrics */}
      <div className="review-metrics mb-3">
        <div><span className="small text-muted">คนเพิ่มใหม่ทั้งหมด</span><strong>{(counts.total || 0).toLocaleString('th-TH')}</strong></div>
        <div><span className="small text-muted">พร้อมกดอนุมัติ</span><strong className="text-success">{(counts.ready || 0).toLocaleString('th-TH')}</strong></div>
        <div><span className="small text-muted">บ้านใหม่รอตรวจ/แก้ข้อมูล</span><strong className="text-warning-emphasis">{(counts.newHouseWarning || 0).toLocaleString('th-TH')}</strong></div>
        <div><span className="small text-muted">อนุมัติรอ LAN ออก HN</span><strong className="text-primary">{(counts.approved || 0).toLocaleString('th-TH')}</strong></div>
        <div><span className="small text-muted">ออก HN แล้ว</span><strong className="text-success">{(counts.synced || 0).toLocaleString('th-TH')}</strong></div>
      </div>

      <div className="alert alert-info py-2 px-3 small mb-3">
        ℹ️ <strong>ระยะที่ 2 พร้อมใช้งาน:</strong> เมื่อกด <strong>🚀 อนุมัติรอออก HN</strong> ระบบ LAN จะดูดไปออกเลข <code>PCU-HN</code> + เขียน <code>patient</code> / <code>ptcardno</code> / <code>person</code> (และสร้าง <code>house</code> ใหม่เฉพาะรายการที่ติ๊กยืนยัน) พร้อมผูกกลับ Supabase อัตโนมัติผ่าน <code>hosxp_registry_link</code> ทุก 1 นาที (ต้องรัน SQL สร้างตาราง <code>survey_person_import_ledger</code> ใน HOSxP ครั้งแรก)
      </div>

      {error && <div className="alert alert-danger small" role="alert">{error}</div>}
      {notice && <div className="alert alert-success small" role="status">{notice}</div>}

      {/* Filters */}
      <form
        className="card border-0 shadow-sm p-3 mb-3"
        onSubmit={(e) => {
          e.preventDefault();
          loadQueue();
        }}
      >
        <div className="row g-2">
          <div className="col-6 col-md-3">
            <label className="form-label small mb-1">สถานะ</label>
            <select
              className="form-select form-select-sm"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="all">ทั้งหมด</option>
              <option value="ready">พร้อมอนุมัติ</option>
              <option value="needs_fix">รอตรวจบ้านใหม่ / แก้ข้อมูล</option>
              <option value="approved">อนุมัติรอ LAN ออก HN</option>
              <option value="failed">ส่งไม่สำเร็จ / ตรวจแก้</option>
              <option value="synced">ออก HN แล้ว</option>
            </select>
          </div>
          <div className="col-6 col-md-2">
            <label className="form-label small mb-1">หมู่บ้าน</label>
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
          <div className="col-12 col-md-7">
            <label className="form-label small mb-1">ค้นหาชื่อ / เลขบัตร / บ้านเลขที่</label>
            <div className="input-group input-group-sm">
              <input
                type="search"
                className="form-control"
                placeholder="พิมพ์ชื่อ นามสกุล เลขบัตร หรือบ้านเลขที่..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <button type="submit" className="btn btn-primary">
                ค้นหา
              </button>
            </div>
          </div>
        </div>
      </form>

      {loading ? (
        <div className="text-center p-4 text-muted" role="status">
          <span className="spinner-border spinner-border-sm me-2" />
          กำลังโหลดคิวขึ้นทะเบียน…
        </div>
      ) : items.length === 0 ? (
        <div className="card border-0 shadow-sm p-4 text-center text-muted">
          ไม่พบรายชื่อเพิ่มใหม่ (<code>P-...</code>) ตามเงื่อนไขที่เลือก
        </div>
      ) : (
        <div className="card border-0 shadow-sm p-3">
          <div className="table-responsive survey-work-table">
            <table className="table align-middle small mb-0">
              <thead>
                <tr>
                  <th>บุคคล / เลขบัตร</th>
                  <th>ข้อมูลขึ้นทะเบียน HOSxP</th>
                  <th>สถานะบ้านใน HOSxP (แบบผสม)</th>
                  <th>สถานะคิว</th>
                  <th style={{ minWidth: 160 }}>จัดการ</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const meta = STATUS_META[item.queueStatus] || STATUS_META.draft;
                  const rt = item.profile?.residencyType || '3';
                  const isInArea = rt === '1' || rt === '3';
                  const checkedNewHouse = Boolean(
                    confirmNewHouseMap[item.personId] ?? item.profile?.allowCreateNewHouse
                  );
                  const rowBusy = busyId === item.personId;

                  return (
                    <tr key={item.personId}>
                      <td>
                        <div className="fw-bold text-dark">{item.name}</div>
                        <div className="text-muted">
                          อายุ {item.age ?? '-'} ปี • {item.maskedCid}
                        </div>
                        <div className="text-muted">
                          บ้าน {item.house || '-'} ม.{item.moo || '-'}
                          {item.vhv && item.vhv !== '-' ? ` • อสม. ${item.vhv}` : ''}
                        </div>
                      </td>
                      <td>
                        <div className="d-flex flex-wrap gap-1 mb-1">
                          <span className="badge bg-light text-dark border">
                            TypeArea {rt}
                          </span>
                          <span className="badge bg-light text-dark border">
                            เพศ: {item.profile?.sex === '1' ? 'ชาย' : item.profile?.sex === '2' ? 'หญิง' : 'ยังไม่ระบุ'}
                          </span>
                          <span className="badge bg-info-subtle text-info-emphasis border">
                            สิทธิ: {item.profile?.pttype || '-'}
                          </span>
                        </div>
                        <div className="text-muted">
                          อาชีพ: {item.profile?.occupation || '001'}
                          {item.profile?.hospmain ? ` • รพ.หลัก: ${item.profile.hospmain}` : ''}
                        </div>
                      </td>
                      <td>
                        {!isInArea ? (
                          <span className="badge bg-secondary-subtle text-secondary-emphasis border">
                            🌐 นอกเขต / Walk-in (หมู่ 0)
                          </span>
                        ) : item.houseExistsInHosxp ? (
                          <div>
                            <span className="badge bg-success-subtle text-success border border-success-subtle">
                              {item.queueStatus === 'synced' && item.createdNewHouse
                                ? '🟢 สร้างบ้านใน HOSxP แล้ว'
                                : '🟢 พบบ้านใน HOSxP แล้ว'}
                            </span>
                            {item.houseId && (
                              <div className="text-muted mt-1" style={{ fontSize: '.7rem' }}>
                                รหัสบ้าน HOSxP: #{item.houseId}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div>
                            <span className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle mb-1">
                              🟠 บ้านใหม่ยังไม่มีใน HOSxP
                            </span>
                            {item.similarHouses?.length > 0 && (
                              <div className="mb-1">
                                <span className="text-muted me-1">ใกล้เคียง:</span>
                                {item.similarHouses.map((sh) => (
                                  <button
                                    key={`${sh.moo}-${sh.house}`}
                                    type="button"
                                    className="btn btn-sm btn-outline-secondary py-0 px-1 me-1 mb-1"
                                    style={{ fontSize: '.7rem' }}
                                    disabled={rowBusy || item.queueStatus !== 'draft'}
                                    onClick={() => applyHouseTypoFix(item, sh.house)}
                                    title={`คลิกเพื่อเปลี่ยนเป็นบ้าน ${sh.house}`}
                                  >
                                    แก้เป็น {sh.house}
                                  </button>
                                ))}
                              </div>
                            )}
                            {item.queueStatus === 'draft' && (
                              <label className="d-flex gap-1 align-items-start mt-1" style={{ cursor: 'pointer', fontSize: '.74rem' }}>
                                <input
                                  type="checkbox"
                                  className="form-check-input mt-0"
                                  checked={checkedNewHouse}
                                  onChange={(e) =>
                                    setConfirmNewHouseMap((prev) => ({
                                      ...prev,
                                      [item.personId]: e.target.checked,
                                    }))
                                  }
                                />
                                <span>ยืนยันเป็นบ้านปลูกใหม่จริง (ให้สร้าง house ใน HOSxP)</span>
                              </label>
                            )}
                          </div>
                        )}
                        {item.readiness?.blockers?.length > 0 && item.queueStatus === 'draft' && (
                          <ul className="text-danger mb-0 mt-1 ps-3" style={{ fontSize: '.72rem' }}>
                            {item.readiness.blockers
                              .filter((b) => b.code !== 'NEW_HOUSE_CONFIRMATION_REQUIRED' || !checkedNewHouse)
                              .map((b) => (
                                <li key={b.code}>{b.message}</li>
                              ))}
                          </ul>
                        )}
                      </td>
                      <td>
                        <span className={`badge ${meta.cls}`}>{meta.label}</span>
                        {item.hn && (
                          <div className="text-success fw-bold mt-1">HN: {item.hn}</div>
                        )}
                        {item.queueStatus === 'synced' && item.createdNewHouse && (
                          <div className="mt-1">
                            <span className="badge bg-info-subtle text-info-emphasis border border-info-subtle">
                              สร้างบ้านใหม่ใน HOSxP แล้ว
                            </span>
                          </div>
                        )}
                        {item.queueStatus === 'failed' && item.lastError && (
                          <div className="text-danger mt-1" style={{ fontSize: '.72rem' }}>
                            {item.lastError}
                          </div>
                        )}
                        {item.approvedBy && item.queueStatus === 'approved' && (
                          <div className="text-muted mt-1" style={{ fontSize: '.72rem' }}>
                            โดย {item.approvedBy}
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="d-flex flex-column gap-1">
                          {item.queueStatus === 'draft' && (
                            <>
                              <button
                                type="button"
                                className="btn btn-sm btn-primary fw-bold"
                                disabled={rowBusy}
                                onClick={() => approveItem(item)}
                              >
                                {rowBusy ? 'กำลังบันทึก…' : '🚀 อนุมัติรอออก HN'}
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-secondary"
                                disabled={rowBusy}
                                onClick={() => openEdit(item)}
                              >
                                ✏️ แก้ไขข้อมูล
                              </button>
                            </>
                          )}
                          {item.queueStatus === 'approved' && (
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-secondary"
                              disabled={rowBusy}
                              onClick={() => cancelApproval(item)}
                            >
                              ↩ ยกเลิกคิว
                            </button>
                          )}
                          {item.queueStatus === 'failed' && (
                            <>
                              <button
                                type="button"
                                className="btn btn-sm btn-primary fw-bold"
                                disabled={rowBusy}
                                onClick={() => approveItem(item)}
                              >
                                {rowBusy ? 'กำลังบันทึก…' : '🚀 อนุมัติส่งใหม่'}
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-secondary"
                                disabled={rowBusy}
                                onClick={() => openEdit(item)}
                              >
                                ✏️ แก้ไขข้อมูล
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-secondary"
                                disabled={rowBusy}
                                onClick={() => cancelApproval(item)}
                              >
                                ↩ คืนสถานะ
                              </button>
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
        </div>
      )}

      {registerOpen && (
        <RegisterScreeningPerson
          onClose={() => setRegisterOpen(false)}
          onRegistered={() => {
            setRegisterOpen(false);
            setNotice('บันทึกบุคคลใหม่เรียบร้อยแล้ว');
            loadQueue();
          }}
        />
      )}

      {editing && (
        <ModalShell
          title={`แก้ไขข้อมูลขึ้นทะเบียน: ${editing.name}`}
          icon="fa-pen-to-square"
          onClose={() => {
            if (!savingEdit) setEditing(null);
          }}
          scrollable
          footer={
            <>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={savingEdit}
                onClick={() => setEditing(null)}
              >
                ยกเลิก
              </button>
              <button
                type="button"
                className="btn btn-primary fw-bold"
                disabled={savingEdit}
                onClick={saveEdit}
              >
                {savingEdit ? 'กำลังบันทึก…' : 'บันทึกการแก้ไข'}
              </button>
            </>
          }
        >
          <div className="row g-2 small">
            <div className="col-6">
              <label className="form-label mb-1">คำนำหน้า</label>
              <input
                className="form-control form-control-sm"
                value={editForm.title || ''}
                onChange={(e) => setEditForm((p) => ({ ...p, title: e.target.value }))}
              />
            </div>
            <div className="col-6">
              <label className="form-label mb-1">เพศ</label>
              <select
                className="form-select form-select-sm"
                value={editForm.sex || '1'}
                onChange={(e) => setEditForm((p) => ({ ...p, sex: e.target.value }))}
              >
                {HOSXP_SEX_OPTIONS.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-6">
              <label className="form-label mb-1">ชื่อ</label>
              <input
                className="form-control form-control-sm"
                value={editForm.fname || ''}
                onChange={(e) => setEditForm((p) => ({ ...p, fname: e.target.value }))}
              />
            </div>
            <div className="col-6">
              <label className="form-label mb-1">นามสกุล</label>
              <input
                className="form-control form-control-sm"
                value={editForm.lname || ''}
                onChange={(e) => setEditForm((p) => ({ ...p, lname: e.target.value }))}
              />
            </div>
            <div className="col-6">
              <label className="form-label mb-1">วันเกิด (ค.ศ.)</label>
              <input
                type="date"
                className="form-control form-control-sm"
                value={editForm.birthDate || ''}
                onChange={(e) => setEditForm((p) => ({ ...p, birthDate: e.target.value }))}
              />
            </div>
            <div className="col-6">
              <label className="form-label mb-1">TypeArea</label>
              <select
                className="form-select form-select-sm"
                value={editForm.residencyType || '3'}
                onChange={(e) => setEditForm((p) => ({ ...p, residencyType: e.target.value }))}
              >
                {HOSXP_TYPE_AREA_OPTIONS.map((t) => (
                  <option key={t.code} value={t.code}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-6">
              <label className="form-label mb-1">สิทธิการรักษา (pttype)</label>
              <select
                className="form-select form-select-sm"
                value={editForm.pttype || '89'}
                onChange={(e) => setEditForm((p) => ({ ...p, pttype: e.target.value }))}
              >
                {HOSXP_PTTYPE_PRESETS.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-3">
              <label className="form-label mb-1">รพ.หลัก</label>
              <input
                className="form-control form-control-sm"
                maxLength={5}
                value={editForm.hospmain || ''}
                onChange={(e) => setEditForm((p) => ({ ...p, hospmain: e.target.value.replace(/\D/g, '').slice(0, 5) }))}
              />
            </div>
            <div className="col-3">
              <label className="form-label mb-1">อาชีพ</label>
              <select
                className="form-select form-select-sm"
                value={editForm.occupation || '001'}
                onChange={(e) => setEditForm((p) => ({ ...p, occupation: e.target.value }))}
              >
                {HOSXP_OCCUPATION_PRESETS.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-6">
              <label className="form-label mb-1">บ้านเลขที่</label>
              <input
                className="form-control form-control-sm"
                value={editForm.house || ''}
                onChange={(e) => setEditForm((p) => ({ ...p, house: e.target.value }))}
              />
            </div>
            <div className="col-6">
              <label className="form-label mb-1">หมู่</label>
              <select
                className="form-select form-select-sm"
                value={editForm.moo || ''}
                onChange={(e) => setEditForm((p) => ({ ...p, moo: e.target.value, vhv: '' }))}
              >
                <option value="">เลือกหมู่</option>
                {VALID_MOOS.map((m) => (
                  <option key={m} value={m}>
                    หมู่ {m}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-12">
              <label className="form-label mb-1">อสม. ประจำบ้าน</label>
              <select
                className="form-select form-select-sm"
                value={editForm.vhv || ''}
                onChange={(e) => setEditForm((p) => ({ ...p, vhv: e.target.value }))}
              >
                <option value="">ไม่ระบุ</option>
                {owners
                  .filter((o) => String(o.moo) === String(editForm.moo))
                  .map((o) => (
                    <option key={o.name} value={o.name}>
                      {o.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="col-12">
              <label className="d-flex gap-2 align-items-center mt-1">
                <input
                  type="checkbox"
                  className="form-check-input mt-0"
                  checked={Boolean(editForm.allowCreateNewHouse)}
                  onChange={(e) => setEditForm((p) => ({ ...p, allowCreateNewHouse: e.target.checked }))}
                />
                <span>ยืนยันว่าเป็นบ้านปลูกใหม่จริง (อนุญาตให้สร้างแถว house ใน HOSxP)</span>
              </label>
            </div>
          </div>
        </ModalShell>
      )}
    </section>
  );
}
