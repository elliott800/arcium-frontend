'use client';

// The Earnings Terminal as an /hq window (src/modules/control/earnings.tsx), inside .hq-kit so the kit's styles apply
// to it alone. Its API (/api/admin/earnings) answers the owner only, so anyone else sees a note instead.
import dynamic from 'next/dynamic';
import { useJson } from '@/ui/kit';
import '@/ui/hq-kit.css';

const Terminal = dynamic(() => import('@/modules/control/earnings'), { ssr: false, loading: () => <p style={{ padding: 16 }}>Loading the terminal…</p> });

export default function EarningsWindow() {
  const { data: me, error } = useJson<{ role?: string }>('/api/me');
  if (!me && !error) return <p style={{ padding: 16 }}>Loading the terminal…</p>;
  if (me?.role !== 'admin') {
    return (
      <div className="hq-kit" style={{ padding: 16 }}>
        <h1 style={{ margin: '0 0 6px', fontSize: 18 }}>Earnings Terminal</h1>
        <p className="m-muted" style={{ margin: 0 }}>This window opens for the owner&apos;s account only.</p>
      </div>
    );
  }
  return <div className="hq-kit"><Terminal /></div>;
}
