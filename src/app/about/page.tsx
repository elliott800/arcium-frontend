// Page: /about, the public About page of the new Arcium frontend, linked from the sign-in page. It carries what the
// old landing page (the www.arciumsignals.com repo, index.php) said: how it works, what you get, pricing, who builds
// it, the free DM. Every way in goes to the sign-in page (/). Images: public/about/.

import type { Metadata } from 'next';
import Link from 'next/link';
import s from './about.module.css';

export const metadata: Metadata = {
  title: 'About',
  description: 'Package your trading techniques into a seed package, optimize them in a silo, and run the resulting models on simulated and live engines.',
};

const SECTIONS = [['how', 'How it works'], ['get', 'What you get'], ['pricing', 'Pricing'], ['about', 'About'], ['free-dm', 'Free DM']];
const Logo = ({ className }: { className?: string }) =>
  <img className={`${s.logo} ${className ?? ''}`} src="/arcium-signals-logo.png" alt="Arcium Signals" width={1195} height={233} />;

export default function About() {
  return (
    <div className={s.page}>
      {/* ── nav ── */}
      <nav className={s.nav} aria-label="Arcium Signals">
        <div className={s.navInner}>
          <a href="#top" aria-label="Arcium Signals, top of the page"><Logo /></a>
          <div className={s.navLinks}>{SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}</div>
          <div className={s.navActions}><Link href="/" className={`${s.btn} ${s.btnSm} ${s.btnPrimary}`}>Sign in</Link></div>
        </div>
      </nav>

      {/* ── hero ── */}
      <header className={s.hero} id="top">
        <div className={s.heroContent}>
          <Logo className={s.heroLogo} />
          <span className={s.eyebrow}>Quantitative Trading Infrastructure</span>
          <h1>Signal research, optimization, and an engine marketplace.</h1>
          <p className={s.lead}>Package your techniques into a <span className={s.hl}>seed package</span>, manage it inside
            a <span className={s.hl}>silo</span> with paired <span className={s.hl}>simulated and live engines</span>, and let
            our <span className={s.hl}>AI pipeline</span> turn it into a range of ready-to-trade models.</p>
          <div className={s.ctas}>
            <Link href="/" className={`${s.btn} ${s.btnPrimary}`}>Sign in</Link>
            <Link href="/" className={s.btn}>Explore as a demo user</Link>
          </div>
        </div>
      </header>

      {/* ── how it works ── */}
      <section id="how" className={s.section}>
        <div className={s.container}>
          <div className={s.sectionHead}>
            <span className={s.eyebrow}>How it works</span>
            <h2>From seed package to live capital</h2>
            <p>Four steps, in order.</p>
          </div>
          <ol className={s.steps}>
            <li><div><h3>Build a seed package</h3>
              <p>Package your <span className={s.hl}>event samplers</span>, <span className={s.hl}>features</span>, <span className={s.hl}>indicators</span>,{' '}
                <span className={s.hl}>alpha models</span>, data sources and broker connections into a seed package with <code>arcium-signals</code>.</p></div></li>
            <li><div><h3>Optimize it in a silo</h3>
              <p>Push the seed to a <span className={s.hl}>silo</span>. The pipeline turns it into a range of models, each fixed to one instrument,
                with <span className={s.hl}>in-sample</span> and <span className={s.hl}>out-of-sample</span> results for review.</p></div></li>
            <li><div><h3>Simulate, then go live</h3>
              <p>Each silo runs a <span className={s.hl}>simulated engine</span> beside a <span className={s.hl}>live engine</span>, so nothing reaches
                the market untested. Snapshot a setup into your <span className={s.hl}>engine hangar</span> to reload or clone it.</p></div></li>
            <li><div><h3>Rent or build models</h3>
              <p>Rent models from top-tier developers, or keep engineering your own from seed packages.</p></div></li>
          </ol>
        </div>
      </section>

      {/* ── what you get ── */}
      <section id="get" className={`${s.section} ${s.alt}`}>
        <div className={s.container}>
          <div className={s.sectionHead}>
            <span className={s.eyebrow}>What you get</span>
            <h2>Ready-to-trade models from your own techniques</h2>
            <p>Bring your modeling techniques in a seed package and choose from the tradeable models that come back.</p>
          </div>
          <div className={s.grid}>
            <div className={s.tile}><h3>Your techniques, private</h3><p>Your seed package stays yours: private unless you choose to publish it.</p></div>
            <div className={s.tile}><h3>A range of models</h3><p>Many tradeable models, not a single strategy, from conservative to aggressive.</p></div>
            <div className={s.tile}><h3>One workspace</h3><p>Every silo, engine and model in one dashboard, from first backtest to funded capital.</p></div>
            <div className={s.tile}><h3>Deploy live</h3><p>Load your selection onto an engine and run it.</p></div>
          </div>
        </div>
      </section>

      {/* ── pricing ── */}
      <section id="pricing" className={s.section}>
        <div className={s.container}>
          <div className={s.sectionHead}>
            <span className={s.eyebrow}>Pricing</span>
            <h2>Rent an engine, a silo, or a model</h2>
            <p>Monthly pricing for infrastructure. Model pricing is set by the developers who build them.</p>
          </div>
          <div className={s.grid}>
            <div className={s.tile}><span className={s.label}>Engine rental</span><div className={s.price}>$30<span>/mo</span></div>
              <p>A simulated and live engine pair in your silo: load models and go live.</p></div>
            <div className={s.tile}><span className={s.label}>Marketplace models</span><div className={s.price}>Varies</div>
              <p>Rent models built by top-tier developers. Each developer sets their own price.</p></div>
            <div className={`${s.tile} ${s.featured}`}><span className={s.label}>Optimization silo</span><div className={s.price}>$50<span>/mo</span></div>
              <p>A silo with dedicated optimization tooling for tuning signals, portfolios and engine configuration.</p></div>
          </div>
        </div>
      </section>

      {/* ── about ── */}
      <section id="about" className={`${s.section} ${s.alt}`}>
        <div className={s.container}>
          <div className={s.about}>
            <span className={s.eyebrow}>Built to run live</span>
            <blockquote>Every engine on Arcium runs on infrastructure built by people who trade — <span>not just people who build software.</span></blockquote>
            <p className={s.muted}>Behind every rented engine is a deployment pipeline designed for uptime, monitoring and control. Signal quality
              means nothing without an execution layer you can trust in production.</p>
            <div className={s.byline}>
              <img className={s.avatar} src="/about/elliott-headshot.jpg" width={120} height={120} alt="Elliott Hamilton" />
              <div><strong>Elliott Hamilton</strong><span>Infrastructure &amp; Deployment Engineer</span></div>
            </div>
          </div>
        </div>
      </section>

      {/* ── free DM ── */}
      <section id="free-dm" className={s.section}>
        <div className={s.container}>
          <div className={s.dm}>
            <a className={s.dmPoster} href="/about/free-dm-poster.jpg" target="_blank" rel="noopener">
              <img src="/about/free-dm-poster.jpg" width={1080} height={1080} loading="lazy" alt="Free DM with a quantitative specialist in cointegration strategies" />
            </a>
            <div>
              <span className={s.eyebrow}>One-on-one · No cost</span>
              <h2>Free DM with a <span className={s.hl}>quantitative specialist</span></h2>
              <p>Talk through cointegration and pairs trading directly with Elliott Hamilton, credited in Perry J. Kaufman&rsquo;s{' '}
                <em>Trading Systems and Methods</em> (6th ed.) for his help with its cointegration section: pairs and spreads, hedge ratios,
                backtest reviews, FX and futures.</p>
              <div className={s.ctas}>
                <a className={`${s.btn} ${s.btnPrimary}`} href="https://www.facebook.com/elliott800" target="_blank" rel="noopener">DM on Facebook</a>
                <a className={s.btn} href="https://discord.gg/uTGgh8dVrf" target="_blank" rel="noopener">Join the Discord</a>
              </div>
              <p className={`${s.note} ${s.muted}`}>Educational discussion only. Not financial advice.</p>
            </div>
          </div>
        </div>
      </section>

      {/* ── footer ── */}
      <footer className={s.footer}>
        <div className={s.container}>
          <div className={s.footerTop}>
            <a href="#top" aria-label="Arcium Signals, top of the page"><Logo /></a>
            <div className={s.footerLinks}>
              {SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}
              <Link href="/">Sign in</Link>
            </div>
          </div>
          <div className={s.footerBottom}>
            <span>&copy; 2026 Arcium Signals. All rights reserved.</span>
            <a className={s.powered} href="https://arciumsites.com" target="_blank" rel="noopener" aria-label="Powered by Arcium Sites">
              <img src="/about/arcium-sites-card-64.png" alt="" width={28} height={28} />
              <span><small>Powered by</small>Arcium <b>Sites</b></span>
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
