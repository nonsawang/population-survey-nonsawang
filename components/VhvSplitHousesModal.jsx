'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { parseMooList } from '@/lib/vhv-admin-utils.mjs';

export default function VhvSplitHousesModal({
  sourceVhv,
  activeVhvs = [],
  mode = 'reassign',
  initialReason = '',
  onClose,
  onCompleted,
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [houses, setHouses] = useState([]);
  const [search, setSearch] = useState('');
  const [mooFilter, setMooFilter] = useState('all');
  const [selectedKeys, setSelectedKeys] = useState(() => new Set());
  const [assignments, setAssignments] = useState({});
  const [batchTargetId, setBatchTargetId] = useState('');
  const [reason, setReason] = useState(initialReason);
  const [saving, setSaving] = useState(false);

  const candidates = useMemo(() => {
    const srcMoos = new Set(parseMooList(sourceVhv?.moo));
    return (activeVhvs || [])
      .filter((v) => v && v.is_active !== false && v.id !== sourceVhv?.id)
      .map((v) => {
        const vMoos = parseMooList(v.moo);
        return {
          ...v,
          mooSet: new Set(vMoos),
          sameSourceMoo: vMoos.some((m) => srcMoos.has(m)),
        };
      })
      .sort((a, b) => {
        if (a.sameSourceMoo !== b.sameSourceMoo) return a.sameSourceMoo ? -1 : 1;
        return String(a.display_name || '').localeCompare(String(b.display_name || ''), 'th');
      });
  }, [activeVhvs, sourceVhv]);

  const loadHouses = useCallback(async () => {
    if (!sourceVhv) return;
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ mode: 'houses' });
      if (sourceVhv.id) qs.set('vhvId', sourceVhv.id);
      else if (sourceVhv.display_name) qs.set('vhvName', sourceVhv.display_name);

      const res = await fetch(`/api/admin/vhv?${qs}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'โหลดรายชื่อบ้านของ อสม. ไม่สำเร็จ');
      }
      setHouses(Array.isArray(data.houses) ? data.houses : []);
      setSelectedKeys(new Set());
      setAssignments({});
    } catch (err) {
      setError(err.message || 'โหลดรายชื่อบ้านไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, [sourceVhv]);

  useEffect(() => {
    loadHouses();
  }, [loadHouses]);

  const availableMoos = useMemo(() => {
    const set = new Set(houses.map((h) => h.moo).filter(Boolean));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'th', { numeric: true }));
  }, [houses]);

  const filteredHouses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return houses.filter((h) => {
      if (mooFilter !== 'all' && h.moo !== mooFilter) return false;
      if (!q) return true;
      return (
        String(h.house || '').toLowerCase().includes(q) ||
        String(h.moo || '').toLowerCase().includes(q) ||
        String(h.headName || '').toLowerCase().includes(q) ||
        (h.previewNames || []).some((n) => String(n).toLowerCase().includes(q))
      );
    });
  }, [houses, search, mooFilter]);

  const allVisibleSelected =
    filteredHouses.length > 0 && filteredHouses.every((h) => selectedKeys.has(h.key));

  const toggleAllVisible = () => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const h of filteredHouses) next.delete(h.key);
      } else {
        for (const h of filteredHouses) next.add(h.key);
      }
      return next;
    });
  };

  const toggleOne = (key) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const setHouseTarget = (key, targetId) => {
    setError('');
    setAssignments((prev) => {
      const next = { ...prev };
      if (!targetId) delete next[key];
      else next[key] = targetId;
      return next;
    });
  };

  const applyBatchTarget = () => {
    if (!batchTargetId || selectedKeys.size === 0) return;
    setError('');
    setAssignments((prev) => {
      const next = { ...prev };
      for (const k of selectedKeys) next[k] = batchTargetId;
      return next;
    });
  };

  const clearSelectedTargets = () => {
    if (selectedKeys.size === 0) return;
    setAssignments((prev) => {
      const next = { ...prev };
      for (const k of selectedKeys) delete next[k];
      return next;
    });
  };

  const assignedList = useMemo(() => {
    return houses
      .filter((h) => Boolean(assignments[h.key]))
      .map((h) => ({ moo: h.moo, house: h.house, targetVhvId: assignments[h.key] }));
  }, [houses, assignments]);

  const targetSummary = useMemo(() => {
    const byId = new Map(candidates.map((c) => [c.id, c]));
    const counts = new Map();
    for (const item of assignedList) {
      const target = byId.get(item.targetVhvId);
      const label = target ? target.display_name : item.targetVhvId;
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    return Array.from(counts.entries());
  }, [assignedList, candidates]);

  const handleSubmit = async () => {
    if (saving || assignedList.length === 0) return;
    setError('');
    setSaving(true);
    try {
      const payload =
        mode === 'offboard'
          ? {
              action: 'offboard_vhv',
              vhvId: sourceVhv.id,
              transferMode: 'split',
              assignments: assignedList,
              reason: reason.trim(),
            }
          : {
              action: 'reassign_houses',
              sourceVhvId: sourceVhv.id || null,
              sourceVhvName: sourceVhv.display_name,
              assignments: assignedList,
              reason: reason.trim(),
            };

      const res = await fetch('/api/admin/vhv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'บันทึกการแบ่งโอนบ้านไม่สำเร็จ');
      }

      const breakdownSource =
        mode === 'offboard' ? data.splitBreakdown || [] : data.breakdown || [];
      const breakdownText = breakdownSource
        .map((b) => `${b.targetVhvName} (${b.houseCount} หลัง)`)
        .join(', ');

      const message =
        mode === 'offboard'
          ? `ถอดถอน อสม. "${sourceVhv.display_name}" และแบ่งโอนบ้าน ${data.transferredHouses} หลัง (${data.transferredPersons} คน) เรียบร้อย${
              breakdownText ? `: ${breakdownText}` : ''
            }`
          : `แบ่งโอนบ้านจาก "${sourceVhv.display_name}" จำนวน ${data.reassignedHouses} หลัง (${data.reassignedPersons} คน) เรียบร้อย${
              breakdownText ? ` → ${breakdownText}` : ''
            }`;

      if (onCompleted) await onCompleted({ message, data, mode });
    } catch (err) {
      setError(err.message || 'บันทึกการแบ่งโอนบ้านไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  };

  if (!sourceVhv) return null;

  return (
    <div
      className="modal fade show d-block"
      style={{ background: 'rgba(0,0,0,.55)', overflowY: 'auto' }}
    >
      <div className="modal-dialog modal-dialog-centered modal-xl">
        <div
          className="modal-content border-0 shadow-lg"
          style={{ borderRadius: 16, overflow: 'hidden' }}
        >
          <div
            className={`modal-header text-white ${
              mode === 'offboard' ? 'bg-danger' : ''
            }`}
            style={mode === 'offboard' ? undefined : { background: 'var(--primary)' }}
          >
            <h5 className="modal-title fw-bold">
              <i className="fa-solid fa-house-circle-check me-2" />
              {mode === 'offboard'
                ? 'แบ่งโอนบ้านรายหลัง & ถอดถอน อสม. เก่า'
                : 'แบ่งโอนบ้านรายหลังให้ อสม. อื่น'}
            </h5>
            <button
              type="button"
              className="btn-close btn-close-white"
              onClick={onClose}
              disabled={saving}
            />
          </div>

          <div className="modal-body p-3 p-md-4">
            {error && (
              <div role="alert" className="alert alert-danger py-2 px-3 small fw-semibold mb-3">
                ⚠️ {error}
              </div>
            )}

            {/* Source Header Card */}
            <div className="p-3 rounded-3 bg-light border mb-3 d-flex justify-content-between align-items-center flex-wrap gap-2">
              <div>
                <span className="small text-muted d-block">อสม. ต้นทาง</span>
                <strong className="fs-6">{sourceVhv.display_name}</strong>{' '}
                {sourceVhv.username && <code className="text-primary">{sourceVhv.username}</code>}
                <span className="badge bg-white text-dark border ms-2">
                  หมู่ {sourceVhv.moo || '-'}
                </span>
              </div>
              <div className="d-flex gap-2 align-items-center">
                <span className="badge bg-primary-subtle text-primary border border-primary-subtle">
                  ทั้งหมด {houses.length} หลัง
                </span>
                <span className="badge bg-success-subtle text-success border border-success-subtle">
                  กำหนดปลายทางแล้ว {assignedList.length} หลัง
                </span>
              </div>
            </div>

            {candidates.length === 0 ? (
              <div className="alert alert-warning mb-0">
                ⚠️ ยังไม่มี อสม. คนอื่นที่เปิดใช้งานอยู่สำหรับรับโอนบ้าน กรุณาเพิ่ม อสม. ใหม่ก่อน
              </div>
            ) : loading ? (
              <div className="text-center py-5 text-muted">
                <span className="spinner-border spinner-border-sm me-2 text-primary" />
                กำลังโหลดรายชื่อบ้านของ {sourceVhv.display_name}...
              </div>
            ) : houses.length === 0 ? (
              <div className="text-center py-4 text-muted">
                ไม่พบบ้านที่อยู่ภายใต้ชื่อ อสม. นี้ในฐานข้อมูลประชากร
              </div>
            ) : (
              <>
                {/* Search + Moo filter */}
                <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    style={{ maxWidth: 280, borderRadius: 10 }}
                    placeholder="🔍 ค้นหาบ้านเลขที่ / หมู่ / ชื่อเจ้าบ้าน"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  {availableMoos.length > 1 && (
                    <div className="btn-group btn-group-sm" role="group" aria-label="กรองหมู่">
                      <button
                        type="button"
                        className={`btn ${
                          mooFilter === 'all' ? 'btn-primary' : 'btn-outline-secondary'
                        }`}
                        onClick={() => setMooFilter('all')}
                      >
                        ทุกหมู่ ({houses.length})
                      </button>
                      {availableMoos.map((m) => (
                        <button
                          key={m}
                          type="button"
                          className={`btn ${
                            mooFilter === m ? 'btn-primary' : 'btn-outline-secondary'
                          }`}
                          onClick={() => setMooFilter(m)}
                        >
                          ม.{m}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Batch Assignment Toolbar */}
                <div className="p-2 px-3 rounded-3 bg-primary-subtle border border-primary-subtle mb-3 d-flex align-items-center flex-wrap gap-2">
                  <span className="small fw-bold text-primary-emphasis">
                    เลือกแล้ว {selectedKeys.size} หลัง:
                  </span>
                  <select
                    className="form-select form-select-sm"
                    style={{ maxWidth: 280 }}
                    value={batchTargetId}
                    onChange={(e) => setBatchTargetId(e.target.value)}
                  >
                    <option value="">-- เลือก อสม. เพื่อกำหนดให้ที่ติ๊กทั้งหมด --</option>
                    {candidates.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.sameSourceMoo ? '★ (หมู่เดียวกัน) ' : ''}
                        {c.display_name} (ม.{c.moo || '-'})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary rounded-pill px-3"
                    disabled={!batchTargetId || selectedKeys.size === 0}
                    onClick={applyBatchTarget}
                  >
                    นำไปใช้กับที่เลือก
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary rounded-pill"
                    disabled={selectedKeys.size === 0}
                    onClick={clearSelectedTargets}
                  >
                    ล้างค่าที่เลือก
                  </button>
                </div>

                {/* Houses Table */}
                <div
                  className="table-responsive border rounded-3 mb-3"
                  style={{ maxHeight: 340, overflowY: 'auto' }}
                >
                  <table className="table table-sm table-hover align-middle mb-0">
                    <thead className="table-light sticky-top">
                      <tr>
                        <th style={{ width: 40 }} className="text-center">
                          <input
                            type="checkbox"
                            className="form-check-input"
                            checked={allVisibleSelected}
                            onChange={toggleAllVisible}
                            aria-label="เลือกบ้านทั้งหมดที่แสดง"
                          />
                        </th>
                        <th style={{ width: 70 }}>หมู่</th>
                        <th style={{ width: 110 }}>บ้านเลขที่</th>
                        <th>เจ้าบ้าน / สมาชิก</th>
                        <th style={{ minWidth: 240 }}>โอนให้ อสม.</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredHouses.map((h) => {
                        const rowCandidates = [...candidates].sort((a, b) => {
                          const aMatch = a.mooSet.has(h.moo);
                          const bMatch = b.mooSet.has(h.moo);
                          if (aMatch !== bMatch) return aMatch ? -1 : 1;
                          return String(a.display_name || '').localeCompare(
                            String(b.display_name || ''),
                            'th'
                          );
                        });
                        const assignedId = assignments[h.key] || '';
                        return (
                          <tr key={h.key} className={assignedId ? 'table-success' : ''}>
                            <td className="text-center">
                              <input
                                type="checkbox"
                                className="form-check-input"
                                checked={selectedKeys.has(h.key)}
                                onChange={() => toggleOne(h.key)}
                                aria-label={`เลือกบ้านเลขที่ ${h.house} หมู่ ${h.moo}`}
                              />
                            </td>
                            <td>
                              <span className="badge bg-light text-dark border">ม.{h.moo}</span>
                            </td>
                            <td className="fw-bold">{h.house}</td>
                            <td>
                              <div className="small fw-semibold">{h.headName}</div>
                              <div className="text-muted" style={{ fontSize: '.75rem' }}>
                                สมาชิก {h.memberCount} คน
                                {h.previewNames?.length > 1
                                  ? ` • ${h.previewNames.slice(0, 2).join(', ')}`
                                  : ''}
                              </div>
                            </td>
                            <td>
                              <select
                                className="form-select form-select-sm"
                                value={assignedId}
                                onChange={(e) => setHouseTarget(h.key, e.target.value)}
                              >
                                <option value="">
                                  {mode === 'offboard'
                                    ? '-- ยังไม่โอน (คงชื่อเดิมไว้) --'
                                    : '-- คงไว้กับคนเดิม --'}
                                </option>
                                {rowCandidates.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.mooSet.has(h.moo) ? '★ ' : ''}
                                    {c.display_name} (ม.{c.moo || '-'})
                                  </option>
                                ))}
                              </select>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Live Summary Breakdown */}
                <div className="p-2 px-3 rounded-3 bg-light border mb-3 small">
                  <div className="fw-bold mb-1">
                    สรุปการแบ่งโอน ({assignedList.length}/{houses.length} หลัง):
                  </div>
                  {targetSummary.length === 0 ? (
                    <span className="text-muted">
                      ยังไม่ได้เลือก อสม. ปลายทาง — เลือกจากตารางด้านบนหรือติ๊กเลือกหลายหลังเพื่อกำหนดพร้อมกัน
                    </span>
                  ) : (
                    <div className="d-flex flex-wrap gap-2">
                      {targetSummary.map(([name, count]) => (
                        <span
                          key={name}
                          className="badge bg-success-subtle text-success border border-success-subtle"
                        >
                          {name}: {count} หลัง
                        </span>
                      ))}
                      {houses.length - assignedList.length > 0 && (
                        <span className="badge bg-secondary-subtle text-secondary border">
                          ยังไม่กำหนด: {houses.length - assignedList.length} หลัง
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="mb-2">
                  <label className="small fw-bold">เหตุผล (ไม่บังคับ — บันทึกลง Audit Log)</label>
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    placeholder="เช่น แบ่งโซนรับผิดชอบใหม่ / ลาออกแบ่งให้ 2 คน"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </div>

                {mode === 'offboard' && (
                  <div className="alert alert-secondary small mb-0 mt-2">
                    <div className="fw-bold mb-1">เมื่อกดยืนยันถอดถอน &amp; แบ่งโอน:</div>
                    <ul className="mb-0 ps-3">
                      <li>โอนเฉพาะบ้านที่กำหนด ({assignedList.length} หลัง) ไปยัง อสม. แต่ละคน</li>
                      <li>ลบชื่อ อสม. เก่าออกจาก Dropdown (<code>vhv_data</code>)</li>
                      <li>ปิดบัญชี + ตัดเซสชัน + ล้างการผูก LINE และเก็บประวัติเดิมไว้ครบ</li>
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="modal-footer bg-light">
            <button
              type="button"
              className="btn btn-outline-secondary rounded-pill"
              onClick={onClose}
              disabled={saving}
            >
              ยกเลิก
            </button>
            <button
              type="button"
              className={`btn fw-bold rounded-pill px-4 ${
                mode === 'offboard' ? 'btn-danger' : 'btn-primary'
              }`}
              disabled={saving || loading || assignedList.length === 0}
              onClick={handleSubmit}
            >
              <i className="fa-solid fa-check me-1" />
              {saving
                ? 'กำลังบันทึก...'
                : mode === 'offboard'
                  ? `ยืนยันแบ่งโอน ${assignedList.length} หลังและถอดถอน`
                  : `ยืนยันโอนบ้านที่กำหนด (${assignedList.length} หลัง)`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
