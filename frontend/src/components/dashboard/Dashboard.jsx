import { useEffect, useRef, useState } from 'react';
import { ShieldAlert, Activity, Search, RefreshCw, AlertTriangle, Send, KeyRound, Database, TrendingUp, BarChart3, Radio, ArrowUp, Download, LogOut, Pause, Play } from 'lucide-react';
import { downloadCSV, downloadJSON } from '../../utils/dossierExport';
import DashboardField from './DashboardField.jsx';
import '../../styles/dashboard.css';

const CATS = {
  fraud: { label: 'Fraud scam', c: '#f23838', rgb: [242, 56, 56] },
  phishing: { label: 'Phishing', c: '#ffbd16', rgb: [255, 189, 22] },
  impersonation: { label: 'Impersonation', c: '#087cf0', rgb: [8, 124, 240] },
  harassment: { label: 'Harassment', c: '#9829e8', rgb: [152, 41, 232] },
  spam: { label: 'Spam call', c: '#13b96b', rgb: [19, 185, 107] },
};
const NAV = [['overview', 'Overview'], ['intelligence', 'Threat intelligence'], ['live', 'Live feed'], ['analytics', 'Analytics'], ['scanner', 'Message scanner'], ['report', 'Report incident'], ['account', 'Settings']];
const FILTERS = ['ALL', 'HIGH_RISK', 'fraud', 'phishing', 'impersonation', 'harassment', 'spam'];
const band = (s) => (s >= 80 ? { n: 'Critical', c: '#c4493f' } : s >= 60 ? { n: 'High', c: '#d9773f' } : s >= 35 ? { n: 'Medium', c: '#d9a441' } : { n: 'Low', c: '#3fa796' });
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const when = (v) => { const d = new Date(v); return v && !Number.isNaN(d.getTime()) ? d.toLocaleString() : String(v || ''); };
const slug = (v) => String(v || 'entity').replace(/[^a-zA-Z0-9_-]/g, '_');
const Shield = () => (<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 2.5 20 6v5.5c0 5.1-3.4 8.3-8 10-4.6-1.7-8-4.9-8-10V6l8-3.5Z" fill="currentColor" /></svg>);

function useInView(once = true) {
  const ref = useRef(null);
  const [on, setOn] = useState(() => typeof window !== 'undefined' && !('IntersectionObserver' in window));
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    if (!('IntersectionObserver' in window)) return undefined;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { setOn(true); if (once) io.disconnect(); } else if (!once) setOn(false);
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.1 });
    io.observe(el);
    return () => io.disconnect();
  }, [once]);
  return [ref, on];
}

function Reveal({ children, delay = 0, className = '', id, as: Tag = 'div' }) {
  const [ref, on] = useInView();
  return (<Tag ref={ref} id={id} className={`rd-reveal${on ? ' is-in' : ''} ${className}`} style={{ '--d': delay * 90 + 'ms' }}>{children}</Tag>);
}

function Count({ value, dec = 0 }) {
  const [ref, on] = useInView();
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (!on) return undefined;
    const to = num(value);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { from.current = to; return undefined; }
    const a = from.current, t0 = performance.now();
    let raf = 0;
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / 900), v = a + (to - a) * (1 - Math.pow(1 - p, 3));
      from.current = v; setShown(v);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, on]);
  const displayValue = on && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? num(value) : shown;
  return <span ref={ref}>{displayValue.toLocaleString(undefined, { minimumFractionDigits: dec, maximumFractionDigits: dec })}</span>;
}

const RC = 2 * Math.PI * 52;
function Ring({ score, label }) {
  const [ref, on] = useInView();
  const s = Math.max(0, Math.min(100, num(score)));
  return (
    <div className="rd-ring" ref={ref}>
      <svg viewBox="0 0 120 120" aria-hidden="true"><circle className="trk" cx="60" cy="60" r="52" /><circle className="val" cx="60" cy="60" r="52" stroke={band(s).c} strokeDasharray={RC} strokeDashoffset={on ? RC * (1 - s / 100) : RC} /></svg>
      <b>{Math.round(s)}</b>{label ? <small>{label}</small> : null}
    </div>
  );
}

function Spark({ data, color }) {
  if (!data || data.length < 2) return <div className="rd-spark" />;
  const w = 100, h = 28, min = Math.min(...data), max = Math.max(...data), span = max - min || 1;
  const pts = data.map((v, i) => ((i / (data.length - 1)) * w).toFixed(1) + ',' + (h - 2 - ((v - min) / span) * (h - 4)).toFixed(1)).join(' ');
  return (<svg className="rd-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true"><polyline points={pts} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" pathLength="1" /></svg>);
}

const DR = 70;
const DC = 2 * Math.PI * DR;
function Donut({ cats, total }) {
  const [ref, on] = useInView();
  let acc = 0;
  const segs = Object.entries(CATS).map(([k, v]) => {
    const len = total ? (num(cats && cats[k]) / total) * DC : 0;
    const s = { k, c: v.c, len, off: acc };
    acc += len;
    return s;
  });
  return (
    <div className="rd-donut" ref={ref}>
      <svg viewBox="0 0 180 180" aria-hidden="true"><circle className="trk" cx="90" cy="90" r={DR} />{segs.map((s) => (<circle key={s.k} cx="90" cy="90" r={DR} stroke={s.c} strokeDasharray={`${on ? Math.max(s.len - 2, 0) : 0} ${DC}`} strokeDashoffset={-s.off} />))}</svg>
      <div><b><Count value={total} /></b><small>reports</small></div>
    </div>
  );
}

function Head({ eyebrow, title, sub }) {
  return (<Reveal className="rd-head"><span className="rd-eyebrow">{eyebrow}</span><h2>{title}</h2>{sub ? <p>{sub}</p> : null}</Reveal>);
}

export default function Dashboard(p) {
  const { user, wsStatus, metrics, reports, filtered, onLogout } = p;
  const root = useRef(null);
  const navEl = useRef(null);
  const navBtn = useRef({});
  const field = useRef(null);
  const prevTop = useRef(null);
  const [active, setActive] = useState('overview');
  const [intro, setIntro] = useState(true);
  const [showTop, setShowTop] = useState(false);
  const [hist, setHist] = useState({ r: [], f: [], v: [], n: [] });

  const cats = (metrics && metrics.categories) || {};
  const catTotal = Object.values(cats).reduce((a, b) => a + num(b), 0);
  const totalIds = num(metrics && metrics.total_identities);
  const flaggedPct = totalIds ? Math.round((num(metrics.high_risk_identities) / totalIds) * 100) : 0;
  const scores = (reports || []).map((r) => num(r.ml_risk_score));
  const avgMl = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
  const criticalNow = (reports || []).filter((r) => String(r.urgency_level || '').toLowerCase() === 'critical').length;
  const online = wsStatus === 'Online';

  useEffect(() => {
    document.documentElement.classList.add('rd-active');
    return () => document.documentElement.classList.remove('rd-active');
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setIntro(false), window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1900);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setHist((h) => {
        const push = (a, v) => [...a, num(v)].slice(-24);
        return { r: push(h.r, metrics && metrics.total_reports), f: push(h.f, metrics && metrics.high_risk_identities), v: push(h.v, metrics && metrics.reports_per_min), n: push(h.n, metrics && metrics.active_subscribers) };
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [metrics]);

  useEffect(() => {
    const top = reports && reports[0];
    const id = top ? top.id || top.created_at || top.contact_value : null;
    if (prevTop.current !== null && id && id !== prevTop.current && field.current) {
      const c = CATS[String(top.report_type || 'fraud').toLowerCase()] || CATS.fraud;
      field.current.pulse(c.rgb);
    }
    prevTop.current = id || prevTop.current || '';
  }, [reports]);

  useEffect(() => {
    let raf = 0;
    let lastY = window.scrollY;
    let lastT = performance.now();
    let moved = 0;
    let top = false;
    const run = () => {
      raf = 0;
      const y = window.scrollY, now = performance.now(), dt = Math.max(16, now - lastT);
      const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      if (root.current) root.current.style.setProperty('--p', Math.min(1, Math.max(0, y / max)).toFixed(4));
      if (field.current) field.current.setEnergy(Math.min(1, (Math.abs(y - lastY) / dt) * 1000 / 1400));
      moved = now; lastY = y; lastT = now;
      const t = y > 520;
      if (t !== top) { top = t; setShowTop(t); }
      if (y > 200 && y + window.innerHeight >= document.documentElement.scrollHeight - 6) setActive('account');
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(run); };
    const idle = setInterval(() => { if (field.current && performance.now() - moved > 250) field.current.setEnergy(0); }, 300);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); clearInterval(idle); if (raf) cancelAnimationFrame(raf); };
  }, []);

  useEffect(() => {
    if (!('IntersectionObserver' in window)) return undefined;
    const vis = new Map();
    const io = new IntersectionObserver((es) => {
      es.forEach((e) => {
        const id = e.target.id.replace('rd-', '');
        if (e.isIntersecting) vis.set(id, e.intersectionRatio); else vis.delete(id);
      });
      let best = null, br = -1;
      vis.forEach((r, id) => { if (r > br) { br = r; best = id; } });
      if (best) setActive(best);
    }, { rootMargin: '-30% 0px -60% 0px', threshold: [0, 0.05, 0.2, 0.5, 1] });
    NAV.forEach(([id]) => { const el = document.getElementById('rd-' + id); if (el) io.observe(el); });
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const nav = navEl.current, btn = navBtn.current[active];
    if (!nav || !btn) return;
    nav.style.setProperty('--x', btn.offsetLeft + 'px');
    nav.style.setProperty('--w', btn.offsetWidth + 'px');
    if (nav.scrollTo) nav.scrollTo({ left: btn.offsetLeft - nav.clientWidth / 2 + btn.offsetWidth / 2, behavior: 'smooth' });
  }, [active]);

  useEffect(() => {
    const el = root.current;
    if (!el) return undefined;
    const move = (e) => {
      const card = e.target && e.target.closest ? e.target.closest('.rd-card') : null;
      if (!card) return;
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', e.clientX - r.left + 'px');
      card.style.setProperty('--my', e.clientY - r.top + 'px');
    };
    el.addEventListener('pointermove', move);
    return () => el.removeEventListener('pointermove', move);
  }, []);

  const go = (id) => {
    const el = document.getElementById('rd-' + id);
    if (!el) return;
    setActive(id);
    el.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  };
  const toTop = () => window.scrollTo({ top: 0, behavior: 'smooth' });
  const pick = (it) => { p.setSearch({ type: 'auto', value: it.contact_value }); p.onSearch(it.contact_value); go('intelligence'); };
  const dossierName = (ext) => 'riskly-dossier-' + slug(p.scanRes && p.scanRes.normalized_value) + '.' + ext;
  const matches = (p.scanRes && p.scanRes.matches) || [];

  const kpis = [
    ['Ingested reports', metrics && metrics.total_reports, hist.r, '#4c9ac9', Database, ''],
    ['Flagged entities', metrics && metrics.high_risk_identities, hist.f, '#f23838', AlertTriangle, ''],
    ['Event velocity', metrics && metrics.reports_per_min, hist.v, '#ffbd16', TrendingUp, 'req/min'],
    ['Live connections', metrics && metrics.active_subscribers, hist.n, '#13b96b', Radio, ''],
  ];

  return (
    <div ref={root} className={`rd-root${intro ? ' booting' : ''}`}>
      <DashboardField apiRef={field} />
      {intro ? (<div className="rd-intro" aria-hidden="true"><span className="r1" /><span className="r2" /><div className="rd-intro-mark"><Shield /></div><p>Session verified</p></div>) : null}

      <header className="rd-top">
        <div className="rd-bar"><i /></div>
        <div className="rd-top-in">
          <div className="rd-brand"><span className="rd-mark"><Shield /></span><b>RISKLY</b><em>SOC TERMINAL</em></div>
          <nav className="rd-nav" ref={navEl} aria-label="Dashboard sections">
            {NAV.map(([id, label]) => (<button type="button" key={id} ref={(el) => { navBtn.current[id] = el; }} className={active === id ? 'on' : ''} aria-current={active === id ? 'true' : undefined} onClick={() => go(id)}>{label}</button>))}
            <span className="rd-ind" />
          </nav>
          <div className="rd-top-r">
            <span className={`rd-pill ${online ? 'ok' : 'warn'}`}><i />Pipeline: {wsStatus}</span>
            <span className="rd-user" title={user && user.email}>{user && user.email}</span>
            <button type="button" className="rd-ghost" onClick={onLogout}><LogOut size={14} aria-hidden="true" />Sign out</button>
          </div>
        </div>
      </header>

      <main className="rd-main">
        <section id="rd-overview" className="rd-anchor rd-hero">
          <Reveal>
            <span className="rd-eyebrow">FRAUD INTELLIGENCE WORKSPACE</span>
            <h1>Overview</h1>
            <p className="rd-lede">Monitor emerging threats, assess suspicious activity, and respond with actionable intelligence.</p>
            <div className="rd-actions">
              <button type="button" className="rd-btn ghost" onClick={() => go('scanner')}><ShieldAlert size={16} aria-hidden="true" />Scan a message</button>
              <button type="button" className="rd-btn" onClick={() => go('report')}><AlertTriangle size={16} aria-hidden="true" />Report an incident</button>
            </div>
          </Reveal>
          <Reveal delay={2} className="rd-posture">
            <div className="rd-radar" aria-hidden="true"><i /><i /><i /></div>
            <Ring score={flaggedPct} label="% flagged" />
            <span>Identities flagged as high risk</span>
          </Reveal>
        </section>

        <div className="rd-grid">
          {kpis.map(([label, val, data, color, Icon, suffix], i) => (
            <Reveal key={label} delay={i} className="rd-card rd-kpi c3" >
              <div className="rd-kpi-h"><span className="rd-ico" style={{ color }}><Icon size={17} aria-hidden="true" /></span><span>{label}</span></div>
              <strong style={{ color }}><Count value={val} />{suffix ? <small>{suffix}</small> : null}</strong>
              <Spark data={data} color={color} />
            </Reveal>
          ))}
        </div>

        <section id="rd-intelligence" className="rd-anchor rd-sec">
          <Head eyebrow="THREAT INTELLIGENCE" title="Know an identity before you trust it" sub="Look up a phone number, UPI ID, email, bank account or link against everything the community has reported." />
          <div className="rd-grid">
            <Reveal delay={1} className="rd-card c7">
              <div className="rd-card-h"><span><Search size={16} aria-hidden="true" />Universal threat lookup</span><em>AUTO-INDEX ACTIVE</em></div>
              <form className="rd-row" onSubmit={(e) => { e.preventDefault(); p.onSearch(); }}>
                <select aria-label="Identifier type" value={p.search.type} onChange={(e) => p.setSearch((s) => ({ ...s, type: e.target.value }))}>
                  <option value="auto">AUTO</option><option value="phone">PHONE</option><option value="upi">UPI ID</option><option value="email">EMAIL</option><option value="bank_account">BANK ACC</option><option value="url">DOMAIN/URL</option>
                </select>
                <input aria-label="Identifier" className="mono" value={p.search.value} onChange={(e) => p.setSearch((s) => ({ ...s, value: e.target.value }))} placeholder="Phone, UPI, email, bank account or scam domain" />
                <button type="submit" className="rd-btn" disabled={p.scanLoading}>{p.scanLoading ? <RefreshCw size={15} className="spin" aria-hidden="true" /> : 'Analyze'}</button>
              </form>
              {p.scanErr ? <p className="rd-err" role="alert">{p.scanErr}</p> : null}
              {p.scanRes ? (
                <div className="rd-result" key={`${p.scanRes.normalized_value}|${p.scanRes.report_count}`}>
                  <div className="rd-ent"><span className="mono">{p.scanRes.normalized_value}</span><i>{p.scanRes.contact_type}</i><em className={p.scanRes.found ? 'ok' : ''}>{p.scanRes.found ? 'Profile identified' : 'Unseen entity'}</em></div>
                  <div className="rd-res-grid">
                    <Ring score={p.scanRes.score} label="risk score" />
                    <div className="rd-stats">
                      <div><span>Urgency</span><b style={{ color: band(num(p.scanRes.score)).c }}>{p.scanRes.risk_level || 'LOW'}</b></div>
                      <div><span>Reports</span><b>{num(p.scanRes.report_count)}</b></div>
                      <div><span>Recidivism</span><b>{p.scanRes.recidivism_multiplier ? `${p.scanRes.recidivism_multiplier}x` : '1.0x'}</b></div>
                    </div>
                  </div>
                  <div className="rd-hist-h"><b>Entity dossier history ({matches.length})</b>
                    <span><button type="button" className="rd-mini" disabled={!matches.length} onClick={() => downloadCSV(matches, dossierName('csv'))}><Download size={12} aria-hidden="true" />CSV</button><button type="button" className="rd-mini" disabled={!matches.length} onClick={() => downloadJSON(matches, dossierName('json'))}><Download size={12} aria-hidden="true" />JSON</button></span>
                  </div>
                  {matches.length ? (
                    <div className="rd-hist">
                      {matches.map((m, i) => (
                        <div className="rd-hist-i" key={m.id || i} style={{ '--i': Math.min(i, 8) }}>
                          <div><b>{m.report_type || 'report'} {'\u00b7'} {m.status || 'logged'}</b><span>Heuristic risk {num(m.ml_risk_score)}%</span></div>
                          {m.description ? <p>{m.description}</p> : null}
                          {m.evidence ? <p className="mono">Evidence: {m.evidence}</p> : null}
                          {m.created_at ? <small>{when(m.created_at)}</small> : null}
                        </div>
                      ))}
                    </div>
                  ) : (<p className="rd-mute">No prior incident records found for this entity.</p>)}
                </div>
              ) : (<p className="rd-mute rd-hint">Results appear here with a risk score, urgency, report count and the full incident history.</p>)}
            </Reveal>

            <Reveal id="rd-analytics" delay={2} className="rd-card rd-anchor c5">
              <div className="rd-card-h"><span><BarChart3 size={16} aria-hidden="true" />Threat vectors</span><em>AGGREGATED</em></div>
              <div className="rd-vec">
                <Donut cats={cats} total={catTotal} />
                <ul>
                  {Object.entries(CATS).map(([k, v]) => { const n = num(cats[k]), pc = catTotal ? Math.round((n / catTotal) * 100) : 0; return (<li key={k} style={{ '--c': v.c }}><i /><span>{v.label}</span><b>{n.toLocaleString()}</b><em>{pc}%</em></li>); })}
                </ul>
              </div>
            </Reveal>
          </div>
        </section>

        <section id="rd-live" className="rd-anchor rd-sec">
          <Head eyebrow="LIVE THREAT FEED" title="Signals as they arrive" sub="Every report filed anywhere on the platform streams in here in real time." />
          <div className="rd-grid">
            <Reveal delay={1} className="rd-card c8">
              <div className="rd-card-h"><span><Activity size={16} aria-hidden="true" />Live ingestion stream</span><em>REAL-TIME TELEMETRY</em></div>
              <div className="rd-tools">
                <span>
                  <button type="button" className={`rd-mini${p.streamPaused ? ' hot' : ''}`} onClick={p.onToggleStream}>{p.streamPaused ? <Play size={12} aria-hidden="true" /> : <Pause size={12} aria-hidden="true" />}{p.streamPaused ? `Resume${p.bufferedCount ? ` (+${p.bufferedCount})` : ''}` : 'Pause'}</button>
                  <button type="button" className="rd-mini" onClick={p.onReconnect}><RefreshCw size={12} aria-hidden="true" />Reconnect</button>
                </span>
                <span>
                  <button type="button" className="rd-mini" disabled={!filtered.length} onClick={() => downloadCSV(filtered, `riskly-feed-${slug(p.feedFilter).toLowerCase()}.csv`)}><Download size={12} aria-hidden="true" />CSV</button>
                  <button type="button" className="rd-mini" disabled={!filtered.length} onClick={() => downloadJSON(filtered, `riskly-feed-${slug(p.feedFilter).toLowerCase()}.json`)}><Download size={12} aria-hidden="true" />JSON</button>
                </span>
              </div>
              <div className="rd-pills" role="group" aria-label="Feed filter">
                {FILTERS.map((f) => (<button type="button" key={f} className={p.feedFilter === f ? 'on' : ''} onClick={() => p.setFeedFilter(f)}>{f === 'HIGH_RISK' ? 'Critical' : f}</button>))}
              </div>
              <div className="rd-feed">
                {filtered.length === 0 ? (<div className="rd-empty"><Radio size={20} aria-hidden="true" /><span>Awaiting threat signals from the stream...</span></div>) : filtered.map((it, i) => {
                  const cat = CATS[String(it.report_type || 'fraud').toLowerCase()] || CATS.fraud;
                  const ml = Math.max(0, Math.min(100, num(it.ml_risk_score)));
                  return (
                    <button type="button" key={it.id || `${it.contact_value}|${it.created_at}|${i}`} className="rd-item" style={{ '--c': cat.c, '--i': Math.min(i, 8) }} onClick={() => pick(it)}>
                      <div className="rd-item-h"><span className="mono">{it.contact_value}</span><i>{it.contact_type}</i><em>{it.report_type}</em></div>
                      {it.description ? <p>{it.description}</p> : null}
                      <div className="rd-item-f"><span>Heuristic risk score <b>{ml}%</b></span><span className="rd-meter"><u style={{ width: ml + '%' }} /></span><span>Urgency <b>{it.urgency_level || 'Standard'}</b></span></div>
                    </button>
                  );
                })}
              </div>
            </Reveal>
            <Reveal delay={2} className="rd-card c4">
              <div className="rd-card-h"><span><Radio size={16} aria-hidden="true" />Stream health</span><em className={online ? 'ok' : ''}>{online ? 'ONLINE' : 'RECONNECTING'}</em></div>
              <ul className="rd-health">
                <li><span>Reports in view</span><b><Count value={(reports || []).length} /></b></li>
                <li><span>Average heuristic risk score</span><b><Count value={avgMl} dec={1} />%</b></li>
                <li><span>Critical in view</span><b style={{ color: '#f23838' }}><Count value={criticalNow} /></b></li>
                <li><span>Buffered while paused</span><b><Count value={p.bufferedCount} /></b></li>
              </ul>
              <p className="rd-mute">Select any item in the feed to open its full dossier in Threat intelligence.</p>
            </Reveal>
          </div>
        </section>

        <section className="rd-sec">
          <Head eyebrow="RESPOND" title="Scan it. Report it. Stop it." sub="Check a suspicious message with your explicit permission, or file an incident for the community." />
          <div className="rd-grid">
            <Reveal id="rd-scanner" delay={1} className="rd-card rd-anchor c6">
              <div className="rd-card-h"><span><ShieldAlert size={16} aria-hidden="true" />Mail and message fraud guard</span><em>PRIVACY-SAFE</em></div>
              <p className="rd-mute">Scan SMS, email or chat text with explicit permission. Raw messages are not stored unless you dispatch them as a report.</p>
              <form className="rd-form" onSubmit={p.onAnalyze}>
                <div className="rd-two">
                  <label>Channel<select value={p.msgScan.channel} onChange={(e) => p.setMsgScan((m) => ({ ...m, channel: e.target.value }))}><option value="sms">SMS / Mobile</option><option value="email">Email / Mail</option><option value="chat">Chat / Messaging</option><option value="manual_paste">Manual paste</option></select></label>
                  <label>Sender (optional)<input className="mono" value={p.msgScan.sender} onChange={(e) => p.setMsgScan((m) => ({ ...m, sender: e.target.value }))} placeholder="+919876543210 or alerts@bank.in" /></label>
                </div>
                <label>Message or email content<textarea rows={3} value={p.msgScan.content} onChange={(e) => p.setMsgScan((m) => ({ ...m, content: e.target.value }))} placeholder="Paste a suspicious SMS, a UPI or KYC prompt, or a phishing email body" /></label>
                <label className="rd-check"><input type="checkbox" checked={!!p.msgScan.consent_granted} onChange={(e) => p.setMsgScan((m) => ({ ...m, consent_granted: e.target.checked }))} /><span>I grant permission to analyse this message for fraud indicators</span></label>
                <button type="submit" className="rd-btn" disabled={p.msgScanLoading}>{p.msgScanLoading ? 'Scanning signals...' : 'Scan message risk'}</button>
              </form>
              {p.msgScanErr ? <p className="rd-err" role="alert">{p.msgScanErr}</p> : null}
              {p.msgScanRes ? (
                <div className="rd-result" key={`${p.msgScanRes.risk_score}|${p.msgScanRes.risk_level}|${(p.msgScanRes.signals_detected || []).length}`}>
                  <div className="rd-res-grid">
                    <Ring score={p.msgScanRes.risk_score} label={p.msgScanRes.risk_level} />
                    <div>
                      <p className="rd-act">{p.msgScanRes.recommended_action}</p>
                      {p.msgScanRes.suggested_category ? <p className="rd-mute">Likely category: <b>{p.msgScanRes.suggested_category}</b></p> : null}
                      {(p.msgScanRes.signals_detected || []).length ? <div className="rd-tags">{p.msgScanRes.signals_detected.map((s) => (<span key={s}>{s}</span>))}</div> : null}
                    </div>
                  </div>
                  {(p.msgScanRes.extracted_entities || []).length ? (
                    <div className="rd-hist">{p.msgScanRes.extracted_entities.map((en, i) => (<div className="rd-hist-i" key={`${en.raw_value}|${i}`} style={{ '--i': Math.min(i, 8) }}><div><b className="mono">{en.raw_value}</b><span>{en.contact_type} {'\u00b7'} {num(en.report_count)} reports {'\u00b7'} {en.risk_level}</span></div></div>))}</div>
                  ) : null}
                </div>
              ) : null}
            </Reveal>

            <Reveal id="rd-report" delay={2} className="rd-card rd-anchor c6">
              <div className="rd-card-h"><span><AlertTriangle size={16} aria-hidden="true" />Dispatch incident log</span><em>COMMUNITY INTELLIGENCE</em></div>
              <p className="rd-mute">Inject verifiable threat data into the intelligence stream.</p>
              <form className="rd-form" onSubmit={p.onReport}>
                <div className="rd-two">
                  <label>Target medium<select value={p.rep.contact_type} onChange={(e) => p.setRep((r) => ({ ...r, contact_type: e.target.value }))}>{['phone', 'email', 'upi', 'bank_account', 'url'].map((t) => (<option key={t} value={t}>{t.toUpperCase()}</option>))}</select></label>
                  <label>Category<select value={p.rep.report_type} onChange={(e) => p.setRep((r) => ({ ...r, report_type: e.target.value }))}><option value="fraud">Fraud (+30)</option><option value="phishing">Phishing (+25)</option><option value="spam">Spam (+10)</option><option value="impersonation">Impersonation (+35)</option><option value="harassment">Harassment (+20)</option></select></label>
                </div>
                <label>Entity identifier<input className="mono" value={p.rep.contact_value} onChange={(e) => p.setRep((r) => ({ ...r, contact_value: e.target.value }))} placeholder="+919876543210 or user@okhdfcbank" /></label>
                <label>Incident summary<textarea rows={3} value={p.rep.description} onChange={(e) => p.setRep((r) => ({ ...r, description: e.target.value }))} placeholder="What happened?" /></label>
                <label>Evidence (optional)<input value={p.rep.evidence || ''} onChange={(e) => p.setRep((r) => ({ ...r, evidence: e.target.value }))} placeholder="Link or reference" /></label>
                <button type="submit" className="rd-btn" disabled={p.reportLoading}>{p.reportLoading ? <RefreshCw size={15} className="spin" aria-hidden="true" /> : <><Send size={14} aria-hidden="true" />Transmit report log</>}</button>
                {p.submitStatus && p.submitStatus.msg ? <p className={p.submitStatus.err ? 'rd-err' : 'rd-okmsg'} role="status">{p.submitStatus.msg}</p> : null}
              </form>
            </Reveal>
          </div>
        </section>

        <section id="rd-account" className="rd-anchor rd-sec">
          <Head eyebrow="WORKSPACE" title="Your session and what is coming next" />
          <div className="rd-grid">
            <Reveal delay={1} className="rd-card c5">
              <div className="rd-card-h"><span><KeyRound size={16} aria-hidden="true" />Operator credentials</span><em className="ok">SESSION ACTIVE</em></div>
              <div className="rd-acct"><span>Signed in</span><b className="mono">{user && user.email}</b><span>Role</span><b>{user && user.role}</b></div>
              <button type="button" className="rd-btn ghost" onClick={onLogout}><LogOut size={15} aria-hidden="true" />Revoke session</button>
            </Reveal>
            <Reveal delay={2} className="rd-card rd-road c7">
              <div><span className="rd-eyebrow">WORKSPACE MODULE {'\u00b7'} IN DEVELOPMENT</span><h3>Case management</h3><p>Case assignment, investigation timelines and audit history will appear here after the case and audit APIs are implemented.</p></div>
              <div><span className="rd-eyebrow">WORKSPACE MODULE {'\u00b7'} IN DEVELOPMENT</span><h3>Threat dossiers</h3><p>Identity dossiers will be expanded with permission-aware evidence access and sanitised shared intelligence.</p></div>
            </Reveal>
          </div>
        </section>
        <p className="rd-foot">Protected analyst access {'\u00b7'} Secure session verification</p>
      </main>

      <button type="button" className={`rd-top-btn${showTop ? ' on' : ''}`} onClick={toTop} aria-label="Back to top" tabIndex={showTop ? 0 : -1}>
        <svg viewBox="0 0 44 44" aria-hidden="true"><circle className="trk" cx="22" cy="22" r="20" /><circle className="val" cx="22" cy="22" r="20" pathLength="1" /></svg>
        <ArrowUp size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
