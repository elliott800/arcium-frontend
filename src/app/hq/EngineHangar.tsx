'use client';

// The Engine Hangar as an /hq window: the workspace module (src/modules/factory/engines.tsx), loaded when the window
// opens, inside .hq-kit so the kit's styles apply to it alone.
import dynamic from 'next/dynamic';
import '@/ui/hq-kit.css';

const Engines = dynamic(() => import('@/modules/factory/engines'), { ssr: false, loading: () => <p style={{ padding: 16 }}>Loading the Engine Hangar…</p> });

export default function EngineHangar() {
  return <div className="hq-kit"><Engines /></div>;
}
