'use client';

// Page: /funds, Arcium Engine Funds (public; owner 2026-12-25). Linked from the sign-in page. The view is
// ./FundsView.tsx (also the Engine Funds window in /hq).
import Link from 'next/link';
import { Shell } from '../_public/Shell';
import t from '../_public/theme.module.css';
import s from './funds.module.css';
import FundsView from './FundsView';

export default function FundsPage() {
  return (
    <Shell actions={<Link className={t.btn} href="/">Sign in</Link>}>
      <div className={s.page}>
        <h1 className={s.title}>Arcium Engine Funds</h1>
        <p className={s.intro}>The performance of the funds run by Arcium engines. Live shows the trading account&apos;s record;
          Simulated shows the same rules on past prices, which is not actual trading. Past performance does not guarantee
          future results. Nothing here is an offer or investment advice.</p>
        <FundsView />
      </div>
    </Shell>
  );
}
