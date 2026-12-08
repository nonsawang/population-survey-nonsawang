'use client';
import { useCallback, useEffect, useState } from 'react';
import { parseMooList } from '@/lib/vhv-admin-utils.mjs';

const STALE_REASON_LABELS = {
  wrong_moo: { text: 'หมู่ไม่ตรงกับบัญชี', badge: 'bg-warning-subtle text-warning-emphasis border-warning-subtle' },
  inactive: { text: 'บัญชีถูกปิดแล้ว', badge: 'bg-secondary-subtle text-secondary border-secondary-subtle' },
  no_account: { text: 'ไม่มีบัญชีในระบบ', badge: 'bg-danger-subtle text-danger border-danger-subtle' },
};

export default function VhvSyncCheckPanel({ onClose, onFixed }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [report, setReport] = useState(null);
  const [selectedTargets, setSelectedTargets] = useState({});
  const [busyKey, setBusyKey] = useState('');
  const [panelNotice, setPanelNotice] = useState('');

  const runScan = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/admin/vhv?mode=sync_check', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'สแกนสุขภาพข้อมูล อสม. ไม่สำเร็จ');
      }
      setReport(data);
      const defaults = {};
      for (const item of data.orphanPopulationNames || []) {
        defaults[item.normName] = item.suggestedVhv?.id || '';
      }
      setSelectedTargets(defaults);
    } catch (err) {
      setError(err.message || 'สแกนสุขภาพข้อมูล อสม. ไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    runScan();
  }, [runScan]);

  const fixOrphanName = async (item, clearToUnspecified = false) => {
    const targetVhvId = selectedTargets[item.normName] || '';
    if (!clearToUnspecified && !targetVhvId) return;

    if (
      clearToUnspecified &&
      typeof window !== 'undefined' &&
      !window.confirm(
        `ต้องการล้างชื่อ อสม. "${item.normName}" ในบ้าน ${item.houseCount} หลัง เป็น "ไม่ระบุ" ใช่หรือไม่?`
      )
    ) {
      return;
    }

    setBusyKey(`orphan:${item.normName}`);
    setPanelNotice('');
    setError('');
    try {
      const res = await fetch('/api/admin/vhv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'fix_orphan_name',
          rawNames: item.rawNames,
          rawName: item.normName,
          targetVhvId: clearToUnspecified ? null : targetVhvId,
          clearToUnspecified,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'แก้ชื่อตกค้างไม่สำเร็จ');
      }
      const msg = clearToUnspecified
        ? `ล้างชื่อ "${item.normName}" เป็น "ไม่ระบุ" แล้ว (${data.updatedHouses} หลัง / ${data.updatedPersons} คน)`
        : `รวมชื่อ "${item.normName}" → "${data.targetVhvName}" เรียบร้อย (${data.updatedHouses} หลัง / ${data.updatedPersons} คน)`;
      setPanelNotice(msg);
      await runScan();
      if (onFixed) onFixed(msg);
    } catch (err) {
      setError(err.message || 'แก้ชื่อตกค้างไม่สำเร็จ');
    } finally {
      setBusyKey('');
    }
  };

  const runDropdownCleanup = async ({ removeRows = [], syncMissingActive = false, key = 'cleanup', confirmMsg = '' }) => {
    if (
      confirmMsg &&
      typeof window !== 'undefined' &&
      !window.confirm(confirmMsg)
    ) {
      return;
    }
    setBusyKey(key);
    setPanelNotice('');
    setError('');
    try {
      const res = await fetch('/api/admin/vhv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'cleanup_vhv_data',
          removeRows,
          syncMissingActive,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'ทำความสะอาด Dropdown ไม่สำเร็จ');
      }
      const msg = `ซิงก์ Dropdown เรียบร้อย (ลบชื่อค้าง ${data.deletedCount} รายการ, เพิ่มที่ขาด ${data.insertedCount} รายการ)`;
      setPanelNotice(msg);
      await runScan();
      if (onFixed) onFixed(msg);
    } catch (err) {
      setError(err.message || 'ทำความสะอาด Dropdown ไม่สำเร็จ');
    } finally {
      setBusyKey('');
    }
  };

  const summary = report?.summary || {
    orphanNameCount: 0,
    orphanHouseCount: 0,
    staleDropdownCount: 0,
    missingDropdownCount: 0,
    totalIssues: 0,
  };
  const orphans = report?.orphanPopulationNames || [];
  const staleRows = report?.staleVhvDataRows || [];
  const missingRows = report?.missingFromVhvData || [];
  const activeVhvs = report?.activeVhvs || [];

  return (
    <div className="card border-info shadow-sm mb-3" style={{ borderRadius: 14, overflow: 'hidden' }}>
      <div className="card-header bg-info-subtle text-info-emphasis d-flex justify-content-between align-items-center flex-wrap gap-2 py-2 px-3">
        <div className="fw-bold">
          <i className="fa-solid fa-stethoscope me-2" />
          ตรวจสุขภาพชื่อ อสม. ทั้งระบบ (Sync Check)
        </div>
        <div className="d-flex align-items-center gap-2">
          <button
            type="button"
            className="btn btn-sm btn-outline-info text-dark rounded-pill"
            onClick={runScan}
            disabled={loading || Boolean(busyKey)}
          >
            <i className="fa-solid fa-rotate me-1" />
            สแกนใหม่
          </button>
          <button
            type="button"
            className="btn-close btn-sm"
            aria-label="ปิดหน้าต่าง Sync Check"
            onClick={onClose}
          />
        </div>
      </div>

      <div className="card-body p-3">
        {panelNotice && (
          <div role="status" className="alert alert-success py-2 px-3 small fw-semibold mb-3">
            ✅ {panelNotice}
          </div>
        )}
        {error && (
          <div role="alert" className="alert alert-danger py-2 px-3 small fw-semibold mb-3">
            ⚠️ {error}
          </div>
        )}

        {loading ? (
          <div className="text-center py-4 text-muted">
            <span className="spinner-border spinner-border-sm me-2 text-info" />
            กำลังสแกนเทียบข้อมูลระหว่าง app_users, vhv_data และฐานทะเบียนบ้าน...
          </div>
        ) : summary.totalIssues === 0 ? (
          <div className="alert alert-success mb-0 d-flex align-items-center justify-content-between flex-wrap gap-2">
            <div>
              <strong>✅ ข้อมูล อสม. ทั้ง 3 ตารางซิงก์ตรงกันทั้งหมด</strong>{' '}
              <span className="small">ไม่พบชื่อ อสม. ตกค้าง สะกดเพี้ยน หรือรายชื่อค้างใน Dropdown</span>
            </div>
          </div>
        ) : (
          <div className="d-flex flex-column gap-3">
            <div className="d-flex flex-wrap gap-2 small">
              <span className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle px-3 py-2">
                ชื่อตกค้าง/สะกดเพี้ยนในทะเบียนบ้าน: {summary.orphanNameCount} ชื่อ ({summary.orphanHouseCount} หลัง)
              </span>
              <span className="badge bg-danger-subtle text-danger border border-danger-subtle px-3 py-2">
                ค้างใน Dropdown (vhv_data): {summary.staleDropdownCount} รายการ
              </span>
              <span className="badge bg-primary-subtle text-primary border border-primary-subtle px-3 py-2">
                อสม. ที่ยังขาดใน Dropdown: {summary.missingDropdownCount} หมู่
              </span>
            </div>

            {/* 1. Orphan / Typo Names in Population */}
            {orphans.length > 0 && (
              <div className="border rounded-3 overflow-hidden">
                <div className="bg-light px-3 py-2 border-bottom fw-bold small">
                  1. ชื่อ อสม. ตกค้าง / สะกดเพี้ยนในทะเบียนบ้าน (<code>population.vhv</code>)
                </div>
                <div className="table-responsive">
                  <table className="table table-sm table-hover align-middle mb-0">
                    <thead className="table-light">
                      <tr>
                        <th>ชื่อที่ค้างในฐานบ้าน</th>
                        <th>จำนวนบ้าน / หมู่</th>
                        <th style={{ minWidth: 280 }}>จับคู่ / โอนให้ อสม. ปัจจุบัน</th>
                        <th className="text-end">จัดการ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {orphans.map((item) => {
                        const rowBusy = busyKey === `orphan:${item.normName}`;
                        const itemMooSet = new Set(item.moos || []);
                        const sortedActive = [...activeVhvs].sort((a, b) => {
                          const aSame = parseMooList(a.moo).some((m) => itemMooSet.has(m));
                          const bSame = parseMooList(b.moo).some((m) => itemMooSet.has(m));
                          if (aSame !== bSame) return aSame ? -1 : 1;
                          return String(a.display_name || '').localeCompare(
                            String(b.display_name || ''),
                            'th'
                          );
                        });

                        return (
                          <tr key={item.normName}>
                            <td>
                              <div className="fw-bold">{item.normName}</div>
                              <div className="d-flex flex-wrap gap-1 mt-1">
                                <span
                                  className={`badge ${
                                    item.isInactiveAccount
                                      ? 'bg-secondary-subtle text-secondary border'
                                      : 'bg-warning-subtle text-warning-emphasis border border-warning-subtle'
                                  }`}
                                >
                                  {item.isInactiveAccount ? 'ปิดบัญชีแล้ว' : 'ไม่มีบัญชีใช้งานชื่อนี้'}
                                </span>
                                {item.rawNames.length > 1 && (
                                  <span className="badge bg-light text-dark border">
                                    มีสะกดเว้นวรรค {item.rawNames.length} แบบ
                                  </span>
                                )}
                              </div>
                            </td>
                            <td>
                              <div className="fw-semibold">
                                {item.houseCount} หลัง / {item.personCount} คน
                              </div>
                              <div className="small text-muted">
                                หมู่ {item.moos.length ? item.moos.join(', ') : '-'}
                              </div>
                            </td>
                            <td>
                              <select
                                className="form-select form-select-sm"
                                value={selectedTargets[item.normName] || ''}
                                onChange={(e) =>
                                  setSelectedTargets((prev) => ({
                                    ...prev,
                                    [item.normName]: e.target.value,
                                  }))
                                }
                              >
                                <option value="">-- เลือก อสม. ที่ถูกต้อง --</option>
                                {sortedActive.map((v) => {
                                  const sameMoo = parseMooList(v.moo).some((m) => itemMooSet.has(m));
                                  return (
                                    <option key={v.id} value={v.id}>
                                      {sameMoo ? '★ ' : ''}
                                      {v.display_name} (ม.{v.moo || '-'})
                                    </option>
                                  );
                                })}
                              </select>
                              {item.suggestedVhv && (
                                <div className="small text-primary mt-1">
                                  ✨ แนะนำ: <strong>{item.suggestedVhv.display_name}</strong> (
                                  {item.suggestedVhv.matchReason})
                                </div>
                              )}
                            </td>
                            <td className="text-end">
                              <div className="d-inline-flex gap-1 flex-wrap justify-content-end">
                                <button
                                  type="button"
                                  className="btn btn-sm btn-success rounded-pill"
                                  disabled={rowBusy || Boolean(busyKey) || !selectedTargets[item.normName]}
                                  onClick={() => fixOrphanName(item, false)}
                                >
                                  ✅ โอนเข้าชื่อนี้
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-secondary rounded-pill"
                                  disabled={rowBusy || Boolean(busyKey)}
                                  onClick={() => fixOrphanName(item, true)}
                                  title="เปลี่ยนเป็น ไม่ระบุ"
                                >
                                  ไม่ระบุ
                                </button>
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

            {/* 2. Stale Dropdown Rows */}
            {staleRows.length > 0 && (
              <div className="border rounded-3 overflow-hidden">
                <div className="bg-light px-3 py-2 border-bottom d-flex justify-content-between align-items-center flex-wrap gap-2">
                  <span className="fw-bold small">
                    2. รายชื่อค้างใน Dropdown (<code>vhv_data</code>) ({staleRows.length} รายการ)
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-danger rounded-pill"
                    disabled={Boolean(busyKey)}
                    onClick={() =>
                      runDropdownCleanup({
                        removeRows: staleRows.map((r) => ({ name: r.name, moo: r.moo })),
                        key: 'cleanup-all-stale',
                        confirmMsg: `ต้องการลบรายชื่อค้างออกจาก Dropdown ทั้งหมด ${staleRows.length} รายการใช่หรือไม่?`,
                      })
                    }
                  >
                    🧹 ล้างชื่อค้างทั้งหมด ({staleRows.length})
                  </button>
                </div>
                <div className="table-responsive">
                  <table className="table table-sm align-middle mb-0">
                    <thead className="table-light">
                      <tr>
                        <th>ชื่อใน Dropdown</th>
                        <th>หมู่</th>
                        <th>สาเหตุ</th>
                        <th className="text-end">ลบ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {staleRows.map((row, idx) => {
                        const meta = STALE_REASON_LABELS[row.reason] || STALE_REASON_LABELS.no_account;
                        return (
                          <tr key={`${row.name}::${row.moo}::${idx}`}>
                            <td className="fw-semibold">{row.name || '(ว่าง)'}</td>
                            <td>
                              <span className="badge bg-light text-dark border">ม.{row.moo || '-'}</span>
                            </td>
                            <td>
                              <span className={`badge border ${meta.badge}`}>{meta.text}</span>
                            </td>
                            <td className="text-end">
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-danger rounded-pill"
                                disabled={Boolean(busyKey)}
                                onClick={() =>
                                  runDropdownCleanup({
                                    removeRows: [{ name: row.name, moo: row.moo }],
                                    key: `del-stale-${idx}`,
                                  })
                                }
                              >
                                🗑️ ลบ
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* 3. Active VHVs Missing from Dropdown */}
            {missingRows.length > 0 && (
              <div className="border rounded-3 overflow-hidden">
                <div className="bg-light px-3 py-2 border-bottom d-flex justify-content-between align-items-center flex-wrap gap-2">
                  <span className="fw-bold small">
                    3. อสม. ใช้งานอยู่แต่ยังไม่มีชื่อใน Dropdown ({missingRows.length} คน)
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary rounded-pill"
                    disabled={Boolean(busyKey)}
                    onClick={() =>
                      runDropdownCleanup({
                        syncMissingActive: true,
                        key: 'sync-missing-active',
                      })
                    }
                  >
                    ⚡ ซิงก์เข้า Dropdown ทั้งหมด
                  </button>
                </div>
                <div className="p-2 px-3 d-flex flex-wrap gap-2">
                  {missingRows.map((u) => (
                    <span
                      key={u.id}
                      className="badge bg-white text-dark border py-2 px-3"
                    >
                      {u.display_name} • ขาดหมู่ {u.missingMoos.join(', ')}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
