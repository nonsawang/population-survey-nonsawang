'use client';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import TopBar from '@/components/TopBar';
import SurveyWorkPanel from '@/components/SurveyWorkPanel';
import MyHouseSurveyProgress from '@/components/MyHouseSurveyProgress';
import PendingTransfersBanner from '@/components/PendingTransfersBanner';
import VhvMissingCidBanner from '@/components/VhvMissingCidBanner';
import VhvSurveyAnnouncementBanner from '@/components/VhvSurveyAnnouncementBanner';

export default function MyHousesPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (!loading && !user) router.replace('/login');
    else if (user && user.role !== 'vhv') router.replace('/tracking');
  }, [user, loading, router]);

  if (loading) {
    return (
      <p role="status" className="text-center py-5 fw-bold">
        กำลังโหลดรายชื่อบ้านที่รับผิดชอบ…
      </p>
    );
  }
  if (!user || user.role !== 'vhv') return null;

  const openHouse = (moo, house) =>
    router.push('/?' + new URLSearchParams({ moo: String(moo), house: String(house) }).toString());

  return (
    <>
      <TopBar />
      <main className="container survey-page is-vhv-clean py-3">
        <h1 className="visually-hidden">บ้านที่ฉันรับผิดชอบ</h1>

        <VhvSurveyAnnouncementBanner user={user} refreshKey={refreshKey} />

        <PendingTransfersBanner
          user={user}
          onResolved={() => setRefreshKey((k) => k + 1)}
          onOpenHouse={openHouse}
        />

        <VhvMissingCidBanner
          user={user}
          refreshKey={refreshKey}
          onResolved={() => setRefreshKey((k) => k + 1)}
          onOpenHouse={openHouse}
        />

        <MyHouseSurveyProgress user={user} refreshKey={refreshKey} />

        <details className="mt-3">
          <summary
            className="text-muted small py-2"
            style={{ cursor: 'pointer' }}
          >
            🖨️ พิมพ์ใบงานกระดาษ / ดูตารางแยกตามประเภทอยู่อาศัย
          </summary>
          <SurveyWorkPanel
            user={user}
            personal
            refreshKey={refreshKey}
            opening={false}
            onOpenHouse={openHouse}
          />
        </details>
      </main>
    </>
  );
}
