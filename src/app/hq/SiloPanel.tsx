'use client';

// The Silo panel as an /hq window (src/modules/factory/silo-panel.tsx), loaded when the window opens, inside .hq-kit
// so the kit's styles apply to it alone.
import dynamic from 'next/dynamic';
import '@/ui/hq-kit.css';

const Silo = dynamic(() => import('@/modules/factory/silo-panel'), { ssr: false, loading: () => <p style={{ padding: 16 }}>Loading the silo…</p> });

export default function SiloPanel() {
  return <div className="hq-kit"><Silo /></div>;
}
