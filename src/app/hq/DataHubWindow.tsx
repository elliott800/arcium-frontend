'use client';

// The Data Hub as an /hq window: the server's Data Hub (src/modules/datahub/hub.tsx, the page datahub.arciumsignals.com
// serves) loaded for the signed-in account, inside .hq-kit so the kit's styles apply to it alone. Its API
// (/api/admin/datahub/*) is the owner's, so anyone else sees a note instead.
import dynamic from 'next/dynamic';
import { useJson } from '@/ui/kit';
import '@/ui/hq-kit.css';

const Hub = dynamic(() => import('@/modules/datahub/hub'), { ssr: false, loading: () => <p style={{ padding: 16 }}>Loading the Data Hub…</p> });

export default function DataHubWindow() {
  const { data: me, error } = useJson<{ role?: string }>('/api/me');
  if (!me && !error) return <p style={{ padding: 16 }}>Loading the Data Hub…</p>;
  if (me?.role !== 'admin') {
    return (
      <div className="hq-kit" style={{ padding: 16 }}>
        <h1 style={{ margin: '0 0 6px', fontSize: 18 }}>Data Hub</h1>
        <p className="m-muted" style={{ margin: 0 }}>Recording lists, sources and every recorded stream. The Data Hub opens here for the owner&apos;s account.</p>
      </div>
    );
  }
  return <div className="hq-kit"><Hub /></div>;
}
