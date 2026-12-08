'use client';
import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { ROLE_LABELS } from '@/lib/auth';
import {
  logFilters,
  activityLogQuery,
  resolveRoleUsernames,
  LOG_PAGE_SIZE,
} from '@/lib/activity-log-query.mjs';

const ROLE_PRIORITY = { staff: 0, admin: 1, manager: 2, vhv: 3 };
const empty = { start: '', end: '', roleFilter: '', selectedUser: '', username: '', action: '' };

export default function ActivityLogPanel({ users = [] }) {
  const [draft, setDraft] = useState(empty);
  const [query, setQuery] = useState({ filters: logFilters(empty), page: 1, version: 0 });
  const [rows, setRows] = useState([]);
  const [count, setCount] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [validation, setValidation] = useState('');

  const userByLowerUsername = useMemo(() => {
    const map = new Map();
    for (const u of users || []) {
      const uname = String(u?.username || '').trim().toLowerCase();
      if (uname) map.set(uname, u);
    }
    return map;
  }, [users]);

  const filteredUserOptions = useMemo(() => {
    const rf = draft.roleFilter;
    return (users || [])
      .filter((u) => {
        if (!u?.username) return false;
        if (!rf) return true;
        if (rf === 'staff_admin') return u.role === 'staff' || u.role === 'admin';
        return u.role === rf;
      })
      .sort((a, b) => {
        const pa = ROLE_PRIORITY[a.role] ?? 9;
        const pb = ROLE_PRIORITY[b.role] ?? 9;
        if (pa !== pb) return pa - pb;
        return String(a.display_name || a.username).localeCompare(
          String(b.display_name || b.username),
          'th'
        );
      });
  }, [users, draft.roleFilter]);

  useEffect(() => {
    if (query.filters.impossible) {
      setLoading(false);
      setError('');
      setRows([]);
      setCount(0);
      return undefined;
    }
    let active = true;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setRows([]);
    setCount(null);
    (async () => {
      try {
        const r = await activityLogQuery(supabase, query.filters, query.page).abortSignal(
          controller.signal
        );
        if (r.error) throw r.error;
        if (active) {
          setRows(r.data || []);
          setCount(r.count);
        }
      } catch {
        if (active) setError('โหลดประวัติไม่สำเร็จ กรุณาลองใหม่');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
      controller.abort();
    };
  }, [query]);

  function applyFilters(nextDraft) {
    try {
      const { usernames, impossible } = resolveRoleUsernames(
        users,
        nextDraft.roleFilter,
        nextDraft.selectedUser
      );
      const filters = logFilters({ ...nextDraft, usernames, impossible });
      setValidation('');
      setQuery((q) => ({ filters, page: 1, version: q.version + 1 }));
    } catch (err) {
      setValidation(err.message);
    }
  }

  function search(e) {
    e.preventDefault();
    applyFilters(draft);
  }

  function reset() {
    setDraft(empty);
    setValidation('');
    setQuery((q) => ({ filters: logFilters(empty), page: 1, version: q.version + 1 }));
  }

  function handleRoleChange(nextRole) {
    const validSelected =
      draft.selectedUser &&
      (users || []).some((u) => {
        if (u.username !== draft.selectedUser) return false;
        if (!nextRole) return true;
        if (nextRole === 'staff_admin') return u.role === 'staff' || u.role === 'admin';
        return u.role === nextRole;
      });
    const nextDraft = {
      ...draft,
      roleFilter: nextRole,
      selectedUser: validSelected ? draft.selectedUser : '',
    };
    setDraft(nextDraft);
    applyFilters(nextDraft);
  }

  function handleUserSelect(nextUsername) {
    const nextDraft = { ...draft, selectedUser: nextUsername };
    setDraft(nextDraft);
    applyFilters(nextDraft);
  }

  const field = (key, label, type = 'text', colClass = 'col-12 col-md-3', placeholder = '') => (
    <div className={colClass}>
      <label className="form-label small fw-semibold mb-1" htmlFor={'log-' + key}>
        {label}
      </label>
      <input
        id={'log-' + key}
        type={type}
        className="form-control form-control-sm"
        maxLength={100}
        placeholder={placeholder}
        value={draft[key]}
        onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
      />
    </div>
  );

  return (
    <section className="card shadow-sm border-0 p-3" aria-label="ประวัติ Action ผู้ใช้">
      <form onSubmit={search}>
        <div className="row g-2 mb-2">
          <div className="col-12 col-md-3">
            <label className="form-label small fw-semibold mb-1" htmlFor="log-role-filter">
              กลุ่มผู้ใช้ / เจ้าหน้าที่
            </label>
            <select
              id="log-role-filter"
              className="form-select form-select-sm"
              value={draft.roleFilter}
              onChange={(e) => handleRoleChange(e.target.value)}
            >
              <option value="">ทุกบทบาท</option>
              <option value="staff">เฉพาะเจ้าหน้าที่</option>
              <option value="staff_admin">เจ้าหน้าที่ + Admin</option>
              <option value="vhv">อสม.</option>
              <option value="manager">ผู้บริหาร</option>
              <option value="admin">Admin</option>
            </select>
          </div>

          <div className="col-12 col-md-3">
            <label className="form-label small fw-semibold mb-1" htmlFor="log-user-select">
              เลือกเจ้าหน้าที่ / ผู้ใช้
            </label>
            <select
              id="log-user-select"
              className="form-select form-select-sm"
              value={draft.selectedUser}
              onChange={(e) => handleUserSelect(e.target.value)}
            >
              <option value="">
                {draft.roleFilter ? '-- ทุกคนในกลุ่มนี้ --' : '-- ทุกคน --'} ({filteredUserOptions.length})
              </option>
              {filteredUserOptions.map((u) => (
                <option key={u.id || u.username} value={u.username}>
                  {u.display_name || u.username} ({u.username}) • {ROLE_LABELS[u.role] || u.role}
                </option>
              ))}
            </select>
          </div>

          {field('username', 'ค้นหา Username (บางส่วน)', 'text', 'col-12 col-md-3', 'พิมพ์บางส่วนของ username')}
          {field('action', 'Action เช่น LOGIN', 'text', 'col-12 col-md-3', 'เช่น LOGIN, MERGE_NEW_PERSON')}
        </div>

        <div className="row g-2 align-items-end">
          {field('start', 'ตั้งแต่วันที่ (เวลาไทย)', 'date', 'col-6 col-md-3')}
          {field('end', 'ถึงวันที่ (รวมวันนี้)', 'date', 'col-6 col-md-3')}
          <div className="col-12 col-md-6 d-flex gap-2 flex-wrap">
            <button className="btn btn-sm btn-primary px-3" type="submit">
              ค้นหา
            </button>
            <button className="btn btn-sm btn-outline-secondary" type="button" onClick={reset}>
              ล้างตัวกรอง
            </button>
            <button
              className="btn btn-sm btn-outline-secondary"
              type="button"
              disabled={loading}
              onClick={() => setQuery((q) => ({ ...q, version: q.version + 1 }))}
            >
              โหลดใหม่
            </button>
          </div>
        </div>
      </form>

      <p className="small text-muted mt-2 mb-2">
        เว้นวันที่เพื่อค้นประวัติทั้งหมดที่ยังอยู่ในฐาน • เลือกกลุ่ม &ldquo;เฉพาะเจ้าหน้าที่&rdquo; หรือเลือกชื่อรายบุคคลได้ทันที • หน้าละ 50 รายการ
      </p>
      {validation && (
        <p role="alert" className="text-danger">
          {validation}
        </p>
      )}
      {loading ? (
        <p role="status">กำลังโหลดประวัติ…</p>
      ) : error ? (
        <p role="alert" className="text-danger">
          {error}
        </p>
      ) : (
        <>
          <p role="status">
            {count !== null ? 'พบ ' + count.toLocaleString('th-TH') + ' รายการ' : 'ไม่ทราบยอดรวม'} • หน้า{' '}
            {query.page}
          </p>
          {!rows.length ? (
            <p>ไม่พบรายการในหน้านี้ตามเงื่อนไขที่เลือก</p>
          ) : (
            <div className="table-responsive">
              <table className="table table-sm align-middle">
                <thead>
                  <tr>
                    <th>เวลา (ไทย)</th>
                    <th>ผู้ใช้</th>
                    <th>Action</th>
                    <th>รายละเอียด</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((log) => {
                    const matchedUser = userByLowerUsername.get(
                      String(log.username || '').trim().toLowerCase()
                    );
                    return (
                      <tr key={log.id}>
                        <td>
                          {log.created_at
                            ? new Date(log.created_at).toLocaleString('th-TH', {
                                timeZone: 'Asia/Bangkok',
                              })
                            : '-'}
                        </td>
                        <td>
                          {matchedUser ? (
                            <div>
                              <div className="fw-semibold">{matchedUser.display_name || '-'}</div>
                              <div className="d-flex align-items-center gap-1 flex-wrap">
                                <code className="text-primary small">{log.username}</code>
                                <span className="badge bg-light text-dark border" style={{ fontSize: '.7rem' }}>
                                  {ROLE_LABELS[matchedUser.role] || matchedUser.role}
                                </span>
                              </div>
                            </div>
                          ) : (
                            log.username || '-'
                          )}
                        </td>
                        <td>{log.action || '-'}</td>
                        <td style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                          {typeof log.details === 'object'
                            ? JSON.stringify(log.details)
                            : log.details || '-'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <nav aria-label="แบ่งหน้าประวัติ" className="d-flex gap-3 align-items-center">
        <button
          className="btn btn-outline-primary"
          disabled={loading || query.page === 1}
          onClick={() => setQuery((q) => ({ ...q, page: q.page - 1 }))}
        >
          ก่อนหน้า
        </button>
        <span>หน้า {query.page}</span>
        <button
          className="btn btn-outline-primary"
          disabled={
            loading ||
            !!error ||
            (count !== null ? query.page * LOG_PAGE_SIZE >= count : rows.length < LOG_PAGE_SIZE)
          }
          onClick={() => setQuery((q) => ({ ...q, page: q.page + 1 }))}
        >
          ถัดไป
        </button>
      </nav>
    </section>
  );
}
