'use client';

// The straddle scanner as an /hq window (src/modules/control/straddles.tsx), inside .hq-kit so the kit's styles apply
// to it alone. Its API (/api/admin/straddles*) answers the owner only, so anyone else sees a note instead.
import dynamic from 'next/dynamic';
import { useJson } from '@/ui/kit';
import '@/ui/hq-kit.css';

const Scanner = dynamic(() => import('@/modules/control/straddles'), { ssr: false, loading: () => <p style={{ padding: 16 }}>Loading the scanner…</p> });

export default function StraddleWindow() {
  const { data: me, error } = useJson<{ role?: string }>('/api/me');
  if (!me && !error) return <p style={{ padding: 16 }}>Loading the scanner…</p>;
  if (me?.role !== 'admin') {
    return (
      <div className="hq-kit" style={{ padding: 16 }}>
        <h1 style={{ margin: '0 0 6px', fontSize: 18 }}>Straddle scanner</h1>
        <p className="m-muted" style={{ margin: 0 }}>This window opens for the owner&apos;s account only.</p>
      </div>
    );
  }
  return <div className="hq-kit"><Scanner /></div>;
}
