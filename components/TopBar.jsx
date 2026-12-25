'use client';
import { useAuth, ROLE_LABELS } from '@/lib/auth';
import { useState, useEffect, useId } from 'react';
import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import ProfileAvatar from '@/components/ProfileAvatar';

const VHV_MAIN_LINKS = [
  ['/my-houses', 'บ้านของฉัน', 'fa-house'],
  ['/?survey=1', 'สำรวจครัวเรือน', 'fa-magnifying-glass'],
  ['/screening', 'คัดกรอง', 'fa-heart-pulse'],
  ['/map', 'แผนที่', 'fa-map-location-dot'],
];

export default function TopBar() {
  const { user, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const isVhv = user?.role === 'vhv';

  useEffect(() => setMenuOpen(false), [pathname]);

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    document.body.classList.toggle('has-vhv-bottom-nav', isVhv);
    return () => {
      document.body.classList.remove('has-vhv-bottom-nav');
    };
  }, [isVhv]);

  const handleVhvNavClick = (href) => {
    setMenuOpen(false);
    if (href.startsWith('/?') && pathname === '/' && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('survey:open-search'));
    }
  };

  const mainLinks = isVhv
    ? VHV_MAIN_LINKS
    : [
        ['/', 'สำรวจครัวเรือน', 'fa-house-user'],
        ['/tracking', 'ติดตามงานสำรวจ', 'fa-list-check'],
        ['/screening', 'คัดกรองรายบุคคล', 'fa-heart-pulse'],
        ['/dental', 'ตรวจฟัน', 'fa-tooth'],
        ['/thai-med', 'แพทย์แผนไทย', 'fa-leaf'],
        ['/map', 'แผนที่', 'fa-map-location-dot'],
        ['/dashboard', 'ภาพรวม', 'fa-chart-pie'],
        ['/vhv-guide', 'คู่มือ อสม.', 'fa-circle-play'],
      ];
  const links =
    user?.role === 'manager'
      ? [...mainLinks.filter((link) => link[0] === '/dashboard'), ...mainLinks.filter((link) => link[0] !== '/dashboard')]
      : mainLinks;

  const navLink = ([href, label, icon]) => {
    const active = pathname === href.split('?')[0];
    return (
      <Link
        key={href}
        href={href}
        onClick={() => (isVhv ? handleVhvNavClick(href) : setMenuOpen(false))}
        className={`top-bar-link${active ? ' is-active' : ''}`}
        aria-current={active ? 'page' : undefined}
      >
        <i className={`fa-solid ${icon}`} aria-hidden="true" />
        {label}
      </Link>
    );
  };

  const handleLogout = () => {
    const S = typeof window !== 'undefined' ? window.Swal : null;
    if (S) {
      S.fire({
        title: 'ออกจากระบบ?',
        icon: 'question',
        showCancelButton: true,
        confirmButtonColor: '#dc3545',
        cancelButtonColor: '#6c757d',
        confirmButtonText: 'ออกจากระบบ',
        cancelButtonText: 'ยกเลิก',
      }).then(async (r) => {
        if (r.isConfirmed && (await logout())) router.push('/login');
      });
    } else {
      if (confirm('ออกจากระบบ?')) logout().then((ok) => { if (ok) router.push('/login'); });
    }
  };

  if (isVhv) {
    const vhvName = user.displayName || user.username;
    const vhvMeta = `อสม.${vhvName}${user.moo ? ` • หมู่ ${user.moo}` : ''}`;
    const guideActive = pathname === '/vhv-guide';

    return (
      <>
        <header className="top-bar vhv-topbar">
          <Link className="vhv-topbar-brand" href="/my-houses">
            <span className="vhv-topbar-title">ระบบสุขภาพโนนสว่าง</span>
            <span className="vhv-topbar-sub">{vhvMeta}</span>
          </Link>

          {/* เมนูบนหน้าจอใหญ่ (Tablet แนวนอน / Desktop) */}
          <nav className="vhv-desktop-nav d-none d-lg-flex" aria-label="เมนูหลัก อสม.">
            {VHV_MAIN_LINKS.map(navLink)}
          </nav>

          {/* มุมขวาบน: ปุ่ม คู่มือ + ออก (เห็นชัดบนมือถือทุกหน้า) */}
          <div className="vhv-topbar-actions">
            <Link
              href="/vhv-guide"
              className={`vhv-top-btn vhv-top-guide${guideActive ? ' is-active' : ''}`}
              aria-current={guideActive ? 'page' : undefined}
            >
              <i className="fa-solid fa-circle-play" aria-hidden="true" />
              <span>คู่มือ</span>
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              className="vhv-top-btn vhv-top-logout"
              aria-label="ออกจากระบบ"
            >
              <i className="fa-solid fa-right-from-bracket" aria-hidden="true" />
              <span>ออก</span>
            </button>
          </div>
        </header>

        {/* Bottom Bar 4 ปุ่มสำหรับ อสม. บนมือถือ (ทางเลือกที่ 1) */}
        <nav className="vhv-bottom-nav d-lg-none" data-tour="vhv-bottom-nav" aria-label="เมนูหลัก อสม.">
          {VHV_MAIN_LINKS.map(([href, label, icon]) => {
            const active = pathname === href.split('?')[0];
            return (
              <Link
                key={href}
                href={href}
                onClick={() => handleVhvNavClick(href)}
                className={`vhv-bottom-link${active ? ' is-active' : ''}`}
                aria-current={active ? 'page' : undefined}
              >
                <i className={`fa-solid ${icon}`} aria-hidden="true" />
                <span>{label}</span>
              </Link>
            );
          })}
        </nav>
      </>
    );
  }

  return (
    <header
      className="top-bar app-navigation"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          setMenuOpen(false);
          document.getElementById(`${menuId}-toggle`)?.focus();
        }
      }}
    >
      <Link className="top-bar-brand" href={user?.role === 'manager' ? '/dashboard' : '/'}>
        <i className="fa-solid fa-hospital me-2" aria-hidden="true" />
        <strong>ระบบสุขภาพโนนสว่าง</strong>
      </Link>
      {user && (
        <>
          <button
            type="button"
            id={`${menuId}-toggle`}
            className="top-bar-menu-toggle"
            aria-expanded={menuOpen}
            aria-controls={menuId}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <i className={`fa-solid ${menuOpen ? 'fa-xmark' : 'fa-bars'}`} aria-hidden="true" />{' '}
            {menuOpen ? 'ปิดเมนู' : 'เมนู'}
          </button>
          <div id={menuId} className={`top-bar-panel${menuOpen ? ' is-open' : ''}`}>
            <nav className="top-bar-main" aria-label="งานหลัก">
              {links.map(navLink)}
              <a
                className="top-bar-link"
                href="https://script.google.com/macros/s/AKfycbxodmongrNvVdVwSGld4uwC6hiu7F6RYyCpr7HSEe9ZJDDCZjxS9feQSEqKuD1QRhFu/exec?page=dashboard"
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setMenuOpen(false)}
                aria-label="รายงาน GAS (เปิดแท็บใหม่)"
              >
                <i className="fa-solid fa-chart-pie" aria-hidden="true" />รายงาน GAS ↗
              </a>
            </nav>
            {['staff', 'admin'].includes(user.role) && (
              <nav className="top-bar-tools" aria-label="เครื่องมือเจ้าหน้าที่">
                {navLink(['/hosxp-review', 'ตรวจสอบก่อนส่ง HOSxP', 'fa-list-check'])}
                {user.role === 'admin' && navLink(['/admin', 'ผู้ดูแล', 'fa-users-gear'])}
              </nav>
            )}
            <div className="top-bar-account">
              <ProfileAvatar src={user.avatarUrl} name={user.displayName || user.username} size={32} />
              <span>
                {user.displayName || user.username}
                <small className="d-block">{ROLE_LABELS[user.role] || user.role}</small>
              </span>
              <button type="button" onClick={handleLogout} className="btn-topbar-logout">
                <i className="fa-solid fa-right-from-bracket" aria-hidden="true" /> ออกจากระบบ
              </button>
            </div>
          </div>
        </>
      )}
    </header>
  );
}
