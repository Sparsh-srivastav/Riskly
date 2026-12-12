import './styles/riskly-design-system.css';
import './styles/auth.css';
import ThreatGrid from './components/auth/ThreatGrid.jsx';
import ShieldField from './components/auth/ShieldField.jsx';
import { useState, useEffect, useRef } from 'react';
import { 
  ShieldAlert, Activity, Search, RefreshCw, AlertTriangle, 
  Send, KeyRound, Database, TrendingUp,
  BarChart3, Radio
} from 'lucide-react';
import { downloadCSV, downloadJSON } from './utils/dossierExport';

import { applyTriageMutationToRows } from './utils/triageStream.js';
const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
const WS_BASE = import.meta.env.VITE_WS_URL || `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws/feed`;
const api = async (path, method = 'GET', body = null, token = null) => {
  const headers = { 'Content-Type': 'application/json' };
  const auth = token || localStorage.getItem('token');
  if (auth) headers['Authorization'] = `Bearer ${auth}`;

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    ...(body ? (() => { const rest = Object.fromEntries(Object.entries(body).filter(([k]) => k !== '_retry')); return Object.keys(rest).length ? { body: JSON.stringify(rest) } : {}; })() : {})
  });

  const data = await res.json().catch(() => ({}));
    if (res.status === 401 && !body?._retry && !path.startsWith('/auth/login') && !path.startsWith('/auth/refresh')) { const rt = localStorage.getItem('refresh_token'); if (rt) { try { const rfRes = await fetch(`${API_BASE}/auth/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: rt }) }); const rfData = await rfRes.json().catch(() => ({})); if (rfRes.ok && rfData.access_token) { localStorage.setItem('token', rfData.access_token); if (rfData.refresh_token) localStorage.setItem('refresh_token', rfData.refresh_token); return await api(path, method, { ...(body || {}), _retry: true }, rfData.access_token); } } catch { /* ignored */ } } localStorage.removeItem('token'); localStorage.removeItem('refresh_token'); }
  if (!res.ok) {
    const msg = Array.isArray(data.detail)
      ? data.detail.map(d => `${d.loc ? d.loc.slice(-1)[0] : 'field'}: ${d.msg}`).join(', ')
      : (data.detail || `HTTP Error ${res.status}`);
    throw new Error(msg);
  }
  return data;
};

const VECTOR_CONFIG = {
  fraud: { label: 'Fraud Scam', color: '#f43f5e', badge: 'bg-rose-500/10 text-rose-400 border-rose-500/20' },
  phishing: { label: 'Phishing', color: '#f59e0b', badge: 'bg-amber-500/10 text-amber-400 border-amber-500/20' },
  impersonation: { label: 'Impersonation', color: '#60A5FA', badge: 'bg-blue-500/10 text-blue-400 border-blue-500/20' },
  harassment: { label: 'Harassment', color: '#38bdf8', badge: 'bg-sky-500/10 text-sky-400 border-sky-500/20' },
  spam: { label: 'Spam Call', color: '#ef4444', badge: 'bg-red-500/10 text-red-400 border-red-500/20' },
};

export default function App() {
  const [activeSection, setActiveSection] = useState('overview');
  const [token, setToken] = useState(() => localStorage.getItem('token') || '');
  const [currentUser, setCurrentUser] = useState(null);
  const [authChecking, setAuthChecking] = useState(
    () => Boolean(localStorage.getItem('token'))
  );
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [reports, setReports] = useState([]);
  const [wsStatus, setWsStatus] = useState('Connecting');
  const [msgScan, setMsgScan] = useState({ channel: 'sms', sender: '', subject: '', content: '', consent_granted: true });
  const [msgScanRes, setMsgScanRes] = useState(null);
  const [msgScanErr, setMsgScanErr] = useState('');
  const [msgScanLoading, setMsgScanLoading] = useState(false);

  const [metrics, setMetrics] = useState({
    total_reports: 0,
    total_identities: 0,
    high_risk_identities: 0,
    reports_per_min: 0,
    active_subscribers: 1,
    categories: {}
  });

  const [auth, setAuth] = useState({ email: '', password: '' });
  const [authErr, setAuthErr] = useState('');
  const [authMode, setAuthMode] = useState('login');
  const [registerPasswordConfirm, setRegisterPasswordConfirm] = useState('');
  const [authSuccess, setAuthSuccess] = useState('');

  const [rep, setRep] = useState({
    contact_type: 'phone',
    contact_value: '+919876543210',
    report_type: 'fraud',
    description: 'Fake lottery prize scam call requesting OTP verification.',
    evidence: ''
  });
  const [submitStatus, setSubmitStatus] = useState({ msg: '', err: false });
  const [loading, setLoading] = useState(false);

  const [search, setSearch] = useState({ type: 'auto', value: '' });
  const [scanRes, setScanRes] = useState(null);
  const [scanLoading, setScanLoading] = useState(false);
  const [scanErr, setScanErr] = useState('');

  const [feedFilter, setFeedFilter] = useState('ALL');
  const [streamPaused, setStreamPaused] = useState(false);
  const [bufferedReports, setBufferedReports] = useState([]);
  const streamPausedRef = useRef(false);
  useEffect(() => { streamPausedRef.current = streamPaused; }, [streamPaused]);

  const wsRef = useRef(null);

  const fetchMetrics = async () => {
    try {
      const data = await api('/reports/analytics/summary');
      setMetrics(data);
    } catch { /* ignored */ }
  };

  useEffect(() => {
    if (!currentUser) return;

    const initialTimer = setTimeout(fetchMetrics, 0);
    const interval = setInterval(fetchMetrics, 4000);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser) {
      return;
    }

    let t;
    const connect = () => {
      const ws = new WebSocket(WS_BASE);
      wsRef.current = ws;
      ws.onopen = () => setWsStatus('Online');
      ws.onmessage = (e) => {
        try {
          const item = JSON.parse(e.data);
          if (item.event_type === 'triage_mutation') {
            setReports(prev => applyTriageMutationToRows(prev, item));
            setBufferedReports(prev => applyTriageMutationToRows(prev, item));
            return;
          }
          if (streamPausedRef.current) {
            setBufferedReports(prev => [item, ...prev.slice(0, 99)]);
          } else {
            setReports(prev => [item, ...prev.slice(0, 49)]);
          }
          setMetrics(prev => {
            const cat = (item.report_type || 'fraud').toLowerCase();
            const currCats = { ...prev.categories };
            currCats[cat] = (currCats[cat] || 0) + 1;
            return {
              ...prev,
              total_reports: prev.total_reports + 1,
              categories: currCats
            };
          });
        } catch { /* ignored */ }
      };
      ws.onclose = () => {
        setWsStatus('Reconnecting');
        t = setTimeout(connect, 3000);
      };
      ws.onerror = () => ws.close();
    };
    connect();
    return () => {
      if (wsRef.current) wsRef.current.close();
      clearTimeout(t);
    };
  }, [currentUser]);

  useEffect(() => {
    let active = true;

    const verifySession = async () => {
      if (!token) {
        setCurrentUser(null);
        setAuthChecking(false);
        return;
      }

      setAuthChecking(true);

      try {
        let user;

        try {
          user = await api('/auth/me', 'GET', null, token);
        } catch {
          const refreshToken = localStorage.getItem('refresh_token');
          if (!refreshToken) throw new Error('Session expired');

          const refreshed = await api('/auth/refresh', 'POST', {
            refresh_token: refreshToken
          });

          localStorage.setItem('token', refreshed.access_token);
          if (refreshed.refresh_token) {
            localStorage.setItem('refresh_token', refreshed.refresh_token);
          }

          if (!active) return;

          setToken(refreshed.access_token);
          user = await api('/auth/me', 'GET', null, refreshed.access_token);
        }

        if (active) {
          setCurrentUser(user);
          setAuthErr('');
        }
      } catch {
        localStorage.removeItem('token');
        localStorage.removeItem('refresh_token');

        if (active) {
          setToken('');
          setCurrentUser(null);
        }
      } finally {
        if (active) setAuthChecking(false);
      }
    };

    verifySession();

    return () => {
      active = false;
    };
  }, [token]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthErr('');
    setAuthSubmitting(true);

    try {
      const data = await api('/auth/login', 'POST', {
        email: auth.email.trim(),
        password: auth.password
      });

      localStorage.setItem('token', data.access_token);
      if (data.refresh_token) {
        localStorage.setItem('refresh_token', data.refresh_token);
      }

      setCurrentUser(null);
      setAuthChecking(true);
      setToken(data.access_token);
      setAuth(a => ({ ...a, password: '' }));
    } catch (err) {
      setAuthErr(err.message);
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    setAuthErr('');
    setAuthSuccess('');

    if (auth.password.length < 8) {
      setAuthErr('Password must contain at least 8 characters.');
      return;
    }

    if (auth.password.length > 128) {
      setAuthErr('Password must not exceed 128 characters.');
      return;
    }

    if (auth.password !== registerPasswordConfirm) {
      setAuthErr('Passwords do not match.');
      return;
    }

    setAuthSubmitting(true);

    try {
      const response = await fetch(`${API_BASE}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: auth.email.trim(),
          password: auth.password
        })
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        const detail = Array.isArray(data.detail)
          ? data.detail.map(item => item.msg).join(', ')
          : (data.detail || `Registration failed (HTTP ${response.status})`);
        throw new Error(detail);
      }

      setAuth(a => ({ ...a, password: '' }));
      setRegisterPasswordConfirm('');
      setAuthMode('login');
      setAuthSuccess('Analyst account created successfully. You can now sign in.');
    } catch (err) {
      setAuthErr(err.message || 'Unable to create your account.');
    } finally {
      setAuthSubmitting(false);
    }
  };
  const handleLogout = async () => {
    const refreshToken = localStorage.getItem('refresh_token');

    try {
      if (refreshToken) {
        await fetch(`${API_BASE}/auth/logout`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: refreshToken })
        });
      }
    } catch {
      // Clear the local session even if the server is unreachable.
    } finally {
      localStorage.removeItem('token');
      localStorage.removeItem('refresh_token');
      setToken('');
      setCurrentUser(null);
    }
  };

  const handleAnalyzeMessage = async (e) => {
    e.preventDefault();
    setMsgScanErr('');
    setMsgScanRes(null);
    if (!msgScan.consent_granted) {
      setMsgScanErr('Explicit permission (consent_granted) is required before scanning messages.');
      return;
    }
    if (!msgScan.content.trim()) {
      setMsgScanErr('Paste or enter a message/email body to analyze.');
      return;
    }
    setMsgScanLoading(true);
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch(`${API_BASE}/reports/analyze-message`, {
        method: 'POST',
        headers,
        body: JSON.stringify(msgScan),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsgScanErr(typeof data.detail === 'string' ? data.detail : 'Message scan failed');
      } else {
        setMsgScanRes(data);
        if (data.extracted_entities && data.extracted_entities.length > 0) {
          const topEnt = data.extracted_entities[0];
          setRep(prev => ({
            ...prev,
            contact_type: topEnt.contact_type || prev.contact_type,
            contact_value: topEnt.normalized_value || prev.contact_value,
            report_type: ['fraud', 'phishing', 'spam', 'impersonation', 'harassment'].includes(data.suggested_category) ? data.suggested_category : prev.report_type,
            description: msgScan.content.slice(0, 300),
          }));
        }
      }
    } catch {
      setMsgScanErr('Network error while analyzing message.');
    } finally {
      setMsgScanLoading(false);
    }
  };

  const handleReport = async (e) => {
    e.preventDefault();
    const val = rep.contact_value.trim();
    if (!val) return setSubmitStatus({ msg: 'Please specify an entity value.', err: true });

    setLoading(true);
    setSubmitStatus({ msg: 'Dispatching incident...', err: false });

    try {
      await api('/reports', 'POST', {
        ...rep,
        contact_value: val,
        description: rep.description.trim() || 'Manual incident submission',
        evidence: rep.evidence.trim() || null
      }, token);

      setSubmitStatus({ msg: 'Incident report verified and logged.', err: false });
      fetchMetrics();
      setTimeout(() => setSubmitStatus({ msg: '', err: false }), 4000);
    } catch (err) {
      setSubmitStatus({ msg: err.message, err: true });
    } finally {
      setLoading(false);
    }
  };

  const triggerSearch = async (val, type = 'auto') => {
    const queryVal = (val || search.value).trim();
    if (!queryVal) return;

    setScanLoading(true);
    setScanErr('');

    try {
      const params = new URLSearchParams({ q: queryVal });
      const data = await api(`/reports/lookup?${params.toString()}`, 'GET', null, token);
      const matches = data.results || [];
      const top = matches[0];
      const maxScore = matches.length
        ? Math.max(...matches.map(r => Number(r.ml_risk_score || 0)))
        : 0;
      const riskLevel = maxScore >= 75 ? 'HIGH' : maxScore >= 45 ? 'MEDIUM' : 'LOW';

      setScanRes({
        found: matches.length > 0,
        normalized_value: top ? top.contact_value : queryVal,
        contact_type: top ? top.contact_type : (type !== 'auto' ? type : 'ENTITY'),
        score: maxScore,
        risk_level: riskLevel,
        report_count: data.total_matches ?? matches.length,
        recidivism_multiplier: matches.length > 1 ? (1 + (matches.length - 1) * 0.25).toFixed(2) : 1.0,
        matches
      });
    } catch (err) {
      setScanErr(err.message);
    } finally {
      setScanLoading(false);
    }
  };

  const navigateToSection = (section) => {
    setActiveSection(section);
    const target = document.getElementById(`riskly-${section}`);
    target?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  };

  useEffect(() => {
    const sectionIds = ['overview', 'threat-intelligence', 'live-feed', 'analytics', 'message-scanner', 'report-incident', 'settings'];
    const elements = sectionIds.map(id => document.getElementById(`riskly-${id}`)).filter(Boolean);
    if (!('IntersectionObserver' in window) || !elements.length) return undefined;

    const observer = new IntersectionObserver(entries => {
      const visible = entries
        .filter(entry => entry.isIntersecting)
        .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
      if (visible?.target.id) setActiveSection(visible.target.id.replace('riskly-', ''));
    }, { rootMargin: '-18% 0px -65% 0px', threshold: [0, 0.15, 0.35, 0.6] });

    elements.forEach(element => observer.observe(element));
    return () => observer.disconnect();
  }, []);

  const totalCatReports = Object.values(metrics.categories || {}).reduce((a, b) => a + b, 0) || 1;

  const filteredReports = reports.filter(item => {
    if (feedFilter === 'ALL') return true;
    if (feedFilter === 'HIGH_RISK') return item.urgency_level?.toLowerCase() === 'critical';
    return (item.report_type || '').toLowerCase() === feedFilter.toLowerCase();
  });

  if (authChecking) {
    return (
      <main style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#0B0E14',
        color: '#cbd5e1',
        fontFamily: 'inherit'
      }}>
        <div style={{ textAlign: 'center' }}>
          <ShieldAlert style={{ width: '34px', height: '34px', color: '#3B82F6', margin: '0 auto 16px' }} />
          <p style={{ fontSize: '13px' }}>Verifying secure analyst session...</p>
        </div>
      </main>
    );
  }

  if (!currentUser) {
    return (
      <main className="riskly-auth-screen">
        <ShieldField />
        <section className="riskly-auth-visual">
          <div className="riskly-auth-brand">
            <span className="riskly-auth-brand-mark" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none">
                <path d="M12 2.5 20 6v5.5c0 5.1-3.4 8.3-8 10-4.6-1.7-8-4.9-8-10V6l8-3.5Z" fill="currentColor" />
              </svg>
            </span>
            <span>RISKLY</span>
          </div>

          <div className="riskly-auth-visual-content">
            <h1>See threats before they become risks.</h1>

            <ThreatGrid /></div>
        </section>

        <section className="riskly-auth-form-side">
                    <svg
            className="riskly-smoke-filter-defs"
            aria-hidden="true"
            focusable="false"
            width="0"
            height="0"
          >
            <defs>
              <filter
                id="riskly-smoke-turbulence"
                x="-40%"
                y="-40%"
                width="180%"
                height="180%"
                colorInterpolationFilters="sRGB"
              >
                <feTurbulence
                  type="fractalNoise"
                  baseFrequency="0.018 0.045"
                  numOctaves="3"
                  seed="8"
                  stitchTiles="stitch"
                  result="smokeNoise"
                >
                  <animate
                    attributeName="baseFrequency"
                    values="0.018 0.045;0.024 0.055;0.018 0.045"
                    dur="12s"
                    repeatCount="indefinite"
                  />
                </feTurbulence>
                <feDisplacementMap
                  in="SourceGraphic"
                  in2="smokeNoise"
                  scale="38"
                  xChannelSelector="R"
                  yChannelSelector="G"
                />
              </filter>
            </defs>
          </svg>
          <div className={`riskly-auth-card${authErr ? ' riskly-auth-shake' : ''}`}>
            <h2>
              {authMode === 'login' ? 'Welcome back' : 'Create your account'}
            </h2>
            <p className="riskly-auth-subtitle">
              {authMode === 'login'
                ? 'Sign in to access your Riskly analyst dashboard.'
                : 'Register to get secure analyst access to Riskly.'}
            </p>

            <form
              onSubmit={handleLogin}
              style={{
                display: authMode === 'login' ? 'flex' : 'none',
                flexDirection: 'column',
                gap: '0'
              }}
            >
              <label>
                Email address
                <input
                  type="email"
                  required
                  autoComplete="username"
                  value={auth.email}
                  onChange={e => setAuth(a => ({ ...a, email: e.target.value }))}
                  placeholder="Enter your registered email"
                />
              </label>

              <label>
                Password
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={auth.password}
                  onChange={e => setAuth(a => ({ ...a, password: e.target.value }))}
                  placeholder="Enter your password"
                />
              </label>

              {authErr && <p className="riskly-auth-error" role="alert">{authErr}</p>}

              <button className="riskly-auth-button" type="submit" disabled={authSubmitting}>
                {authSubmitting ? 'Authenticating...' : 'Sign In Securely'}
              </button>
            </form>

            <form
              onSubmit={handleRegister}
              style={{
                display: authMode === 'register' ? 'flex' : 'none',
                flexDirection: 'column',
                gap: '0'
              }}
            >
              <label>
                Email address
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={auth.email}
                  onChange={e => setAuth(a => ({ ...a, email: e.target.value }))}
                  placeholder="Enter your email"
                />
              </label>

              <label>
                Password
                <input
                  type="password"
                  required
                  minLength={8}
                  maxLength={128}
                  autoComplete="new-password"
                  value={auth.password}
                  onChange={e => setAuth(a => ({ ...a, password: e.target.value }))}
                  placeholder="Create a password (8â€“128 characters)"
                />
              </label>

              <label>
                Confirm password
                <input
                  type="password"
                  required
                  autoComplete="new-password"
                  value={registerPasswordConfirm}
                  onChange={e => setRegisterPasswordConfirm(e.target.value)}
                  placeholder="Re-enter your password"
                />
              </label>

              {authErr && <p className="riskly-auth-error" role="alert">{authErr}</p>}

              <button className="riskly-auth-button" type="submit" disabled={authSubmitting}>
                {authSubmitting ? 'Creating account...' : 'Create Analyst Account'}
              </button>
            </form>

            {authSuccess && (
              <p className="riskly-auth-success" role="status">{authSuccess}</p>
            )}

            <button
              className="riskly-auth-button is-secondary"
              type="button"
              disabled={authSubmitting}
              onClick={() => {
                setAuthMode(mode => mode === 'login' ? 'register' : 'login');
                setAuthErr('');
                setAuthSuccess('');
                setRegisterPasswordConfirm('');
                setAuth(a => ({ ...a, password: '' }));
              }}
            >
              {authMode === 'login'
                ? 'New to Riskly? Create an analyst account'
                : 'Already registered? Sign in'}
            </button>

            <p style={{
              margin: '20px 0 0',
              textAlign: 'center',
              fontSize: '11px',
              color: 'var(--auth-muted)'
            }}>
              Protected analyst access Â· Secure session verification
            </p>
          </div>
        </section>
      </main>
    );
  }

  return (
    <div className="riskly-app" style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', background: '#0B0E14' }}>
      
      {/* Top Navbar */}
      <header style={{ 
        borderBottom: '1px solid rgba(255, 255, 255, 0.07)', 
        background: 'rgba(12, 14, 22, 0.95)',
        backdropFilter: 'blur(12px)',
        position: 'sticky',
        top: 0,
        zIndex: 50,
        padding: '12px 24px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div style={{
            width: '32px',
            height: '32px',
            borderRadius: '8px',
            background: '#2563EB',
            border: '1px solid #3B82F6',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}>
            <ShieldAlert style={{ width: '16px', height: '16px', color: '#fff' }} />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '15px', fontWeight: '700', letterSpacing: '-0.02em', color: '#f8fafc' }}>RISKLY</span>
              <span style={{ 
                fontSize: '10px', 
                fontWeight: '600', 
                background: 'rgba(37, 99, 235, 0.14)', 
                color: '#60A5FA', 
                border: '1px solid rgba(59, 130, 246, 0.35)', 
                padding: '2px 6px', 
                borderRadius: '4px' 
              }}>SOC TERMINAL</span>
            </div>
            <p style={{ fontSize: '11px', color: '#64748b', marginTop: '1px' }}>Personal Fraud Risk Intelligence Engine</p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          <div style={{ 
            display: 'flex', 
            alignItems: 'center', 
            gap: '8px', 
            background: '#121522', 
            border: '1px solid rgba(255, 255, 255, 0.06)',
            padding: '5px 12px',
            borderRadius: '6px'
          }}>
            <span style={{ 
              width: '7px', 
              height: '7px', 
              borderRadius: '50%', 
              backgroundColor: wsStatus === 'Online' ? '#10b981' : '#f59e0b',
              boxShadow: wsStatus === 'Online' ? '0 0 8px #10b981' : 'none'
            }} />
            <span className="font-mono" style={{ fontSize: '11px', color: '#94a3b8' }}>Pipeline: {wsStatus}</span>
          </div>

          {currentUser ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <span style={{ 
                fontSize: '11px', 
                background: 'rgba(16, 185, 129, 0.1)', 
                color: '#34d399', 
                border: '1px solid rgba(16, 185, 129, 0.2)', 
                padding: '4px 10px', 
                borderRadius: '6px',
                fontWeight: '600'
              }}>Analyst Session Active</span>
              <button 
                onClick={handleLogout}
                style={{
                  background: '#191f33',
                  border: '1px solid rgba(255, 255, 255, 0.08)',
                  color: '#cbd5e1',
                  fontSize: '11px',
                  padding: '5px 12px',
                  borderRadius: '6px',
                  cursor: 'pointer'
                }}
              >Sign Out</button>
            </div>
          ) : (
            <span style={{ 
              fontSize: '11px', 
              background: 'rgba(245, 158, 11, 0.1)', 
              color: '#fbbf24', 
              border: '1px solid rgba(245, 158, 11, 0.2)', 
              padding: '4px 10px', 
              borderRadius: '6px' 
            }}>Read-Only View</span>
          )}
        </div>
      </header>

      {/* Global Executive Metric Strip */}
      <section style={{ 
        borderBottom: '1px solid rgba(255, 255, 255, 0.06)', 
        background: '#0b0d15', 
        padding: '14px 24px' 
      }}>
        <div style={{ 
          maxWidth: '1280px', 
          margin: '0 auto', 
          display: 'grid', 
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', 
          gap: '12px' 
        }}>
          
          <div className="risk-card" style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div style={{ padding: '8px', background: 'rgba(37, 99, 235, 0.12)', border: '1px solid rgba(59, 130, 246, 0.25)', borderRadius: '8px', color: '#60A5FA' }}>
              <Database style={{ width: '18px', height: '18px' }} />
            </div>
            <div>
              <span style={{ fontSize: '10px', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: '600' }}>Ingested Reports</span>
              <p className="font-mono" style={{ fontSize: '18px', fontWeight: '700', color: '#f8fafc', marginTop: '2px' }}>
                {metrics.total_reports.toLocaleString()}
              </p>
            </div>
          </div>

          <div className="risk-card" style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div style={{ padding: '8px', background: 'rgba(244, 63, 94, 0.1)', borderRadius: '8px', color: '#fb7185' }}>
              <AlertTriangle style={{ width: '18px', height: '18px' }} />
            </div>
            <div>
              <span style={{ fontSize: '10px', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: '600' }}>Flagged Entities</span>
              <p className="font-mono" style={{ fontSize: '18px', fontWeight: '700', color: '#fb7185', marginTop: '2px' }}>
                {metrics.high_risk_identities.toLocaleString()}
              </p>
            </div>
          </div>

          <div className="risk-card" style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div style={{ padding: '8px', background: 'rgba(245, 158, 11, 0.1)', borderRadius: '8px', color: '#fbbf24' }}>
              <TrendingUp style={{ width: '18px', height: '18px' }} />
            </div>
            <div>
              <span style={{ fontSize: '10px', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: '600' }}>Event Velocity</span>
              <p className="font-mono" style={{ fontSize: '18px', fontWeight: '700', color: '#fbbf24', marginTop: '2px' }}>
                {metrics.reports_per_min} <span style={{ fontSize: '10px', color: '#64748b', fontWeight: '400' }}>req/min</span>
              </p>
            </div>
          </div>

          <div className="risk-card" style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div style={{ padding: '8px', background: 'rgba(16, 185, 129, 0.1)', borderRadius: '8px', color: '#34d399' }}>
              <Radio style={{ width: '18px', height: '18px' }} />
            </div>
            <div>
              <span style={{ fontSize: '10px', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: '600' }}>Live Stream Nodes</span>
              <p className="font-mono" style={{ fontSize: '18px', fontWeight: '700', color: '#34d399', marginTop: '2px' }}>
                {metrics.active_subscribers}
              </p>
            </div>
          </div>

        </div>
      </section>

      <nav className="riskly-workspace-nav" aria-label="Riskly workspace navigation">
        <div className="riskly-workspace-nav-inner">
          <div className="riskly-nav-group">
            <span className="riskly-nav-caption">WORKSPACE</span>
            {[
              ['overview', 'Overview'],
              ['threat-intelligence', 'Threat intelligence'],
              ['live-feed', 'Live threat feed'],
              ['analytics', 'Analytics'],
              ['message-scanner', 'Message scanner'],
              ['report-incident', 'Report incident'],
            ].map(([id, label]) => (
              <button key={id} type="button" className={`riskly-nav-item${activeSection === id ? ' is-active' : ''}`} onClick={() => navigateToSection(id)} aria-current={activeSection === id ? 'page' : undefined}>
                <span className="riskly-nav-dot" aria-hidden="true" />{label}
              </button>
            ))}
          </div>
          <div className="riskly-nav-group riskly-nav-secondary">
            <span className="riskly-nav-caption">MORE</span>
            {[
              ['cases', 'Case management'],
              ['dossiers', 'Threat dossiers'],
              ['settings', 'Settings'],
            ].map(([id, label]) => (
              <button key={id} type="button" className={`riskly-nav-item${activeSection === id ? ' is-active' : ''}`} onClick={() => id === 'settings' ? navigateToSection(id) : (setActiveSection(id), document.getElementById(`riskly-${id}-placeholder`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }))} aria-current={activeSection === id ? 'page' : undefined}>
                <span className="riskly-nav-dot" aria-hidden="true" />{label}
                {(id === 'cases' || id === 'dossiers') && <span className="riskly-nav-soon">Coming soon</span>}
              </button>
            ))}
          </div>
        </div>
      </nav>

      {/* Milestone 4: dashboard overview and primary actions */}
      <section className="riskly-overview-hero" aria-labelledby="riskly-overview-title">
        <div className="riskly-overview-copy">
          <span className="riskly-eyebrow">FRAUD INTELLIGENCE WORKSPACE</span>
          <h1 id="riskly-overview-title">Overview</h1>
          <p>Monitor emerging threats, assess suspicious activity, and respond with actionable intelligence.</p>
        </div>
        <div className="riskly-quick-actions" aria-label="Quick actions">
          <button type="button" className="riskly-action-secondary" onClick={() => navigateToSection('message-scanner')}>
            <ShieldAlert aria-hidden="true" size={16} /> Scan a message
          </button>
          <button type="button" className="riskly-action-primary" onClick={() => navigateToSection('report-incident')}>
            <AlertTriangle aria-hidden="true" size={16} /> Report an incident
          </button>
        </div>
      </section>

      {/* Main Command Dashboard */}
      <main id="riskly-overview" className="soc-main-grid">
        
        {/* Column 1: Universal Scanner & Ingestion Stream */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          
          {/* Universal Reputation Scanner */}
          <div id="riskly-threat-intelligence" className="risk-card" style={{ padding: '18px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Search style={{ width: '15px', height: '15px', color: '#60A5FA' }} />
                <span style={{ fontSize: '12px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.04em', color: '#e2e8f0' }}>Universal Threat Lookup</span>
              </div>
              <span className="font-mono" style={{ 
                fontSize: '10px', 
                background: 'rgba(99, 102, 241, 0.1)', 
                color: '#60A5FA', 
                border: '1px solid rgba(99, 102, 241, 0.2)', 
                padding: '3px 8px', 
                borderRadius: '4px' 
              }}>AUTO-INDEX ACTIVE</span>
            </div>

            <form onSubmit={(e) => { e.preventDefault(); triggerSearch(); }} style={{ display: 'flex', gap: '8px' }}>
              <select
                value={search.type}
                onChange={(e) => setSearch(s => ({ ...s, type: e.target.value }))}
                className="risk-input"
                style={{ fontSize: '12px', padding: '9px 12px', cursor: 'pointer' }}
              >
                <option value="auto">AUTO</option>
                <option value="phone">PHONE</option>
                <option value="upi">UPI ID</option>
                <option value="email">EMAIL</option>
                <option value="bank_account">BANK ACC</option>
                <option value="url">DOMAIN/URL</option>
              </select>

              <input
                type="text"
                value={search.value}
                onChange={(e) => setSearch(s => ({ ...s, value: e.target.value }))}
                placeholder="Query phone, UPI, email, bank account, or scam domain..."
                className="risk-input font-mono"
                style={{ flex: 1, fontSize: '12px', padding: '9px 14px' }}
              />

              <button
                type="submit"
                disabled={scanLoading}
                style={{
                  background: '#2563EB',
                  border: 'none',
                  color: '#ffffff',
                  fontSize: '12px',
                  fontWeight: '600',
                  padding: '9px 18px',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  transition: 'background 0.15s ease'
                }}
              >
                {scanLoading ? <RefreshCw style={{ width: '14px', height: '14px', animation: 'spin 1s linear infinite' }} /> : 'Analyze'}
              </button>
            </form>

            {scanErr && <p style={{ fontSize: '11px', color: '#fb7185', marginTop: '10px' }}>{scanErr}</p>}

            {/* Diagnostic Scorecard */}
            {scanRes && (
              <div style={{ marginTop: '16px', paddingTop: '14px', borderTop: '1px solid rgba(255, 255, 255, 0.06)' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span className="font-mono" style={{ fontSize: '13px', fontWeight: '600', color: '#f8fafc' }}>{scanRes.normalized_value}</span>
                    <span style={{ fontSize: '10px', textTransform: 'uppercase', background: '#1c2236', color: '#94a3b8', padding: '2px 6px', borderRadius: '4px' }}>
                      {scanRes.contact_type}
                    </span>
                  </div>
                  {scanRes.found ? (
                    <span style={{ fontSize: '10px', color: '#34d399', background: 'rgba(16, 185, 129, 0.1)', padding: '2px 8px', borderRadius: '4px', fontWeight: '600' }}>
                      Profile Identified
                    </span>
                  ) : (
                    <span style={{ fontSize: '10px', color: '#94a3b8', background: '#1c2236', padding: '2px 8px', borderRadius: '4px' }}>
                      Unseen Entity
                    </span>
                  )}
                </div>

                <div className="soc-dossier-grid">
                  <div style={{ background: '#131726', padding: '10px', borderRadius: '8px', border: '1px solid rgba(255, 255, 255, 0.04)' }}>
                    <span style={{ fontSize: '10px', color: '#64748b', display: 'block' }}>Risk Score</span>
                    <span className="font-mono" style={{ fontSize: '16px', fontWeight: '700', color: scanRes.score >= 50 ? '#fb7185' : '#34d399' }}>
                      {scanRes.score}<span style={{ fontSize: '10px', color: '#64748b' }}>/100</span>
                    </span>
                  </div>

                  <div style={{ background: '#131726', padding: '10px', borderRadius: '8px', border: '1px solid rgba(255, 255, 255, 0.04)' }}>
                    <span style={{ fontSize: '10px', color: '#64748b', display: 'block' }}>Urgency</span>
                    <span className="font-mono" style={{ fontSize: '12px', fontWeight: '700', textTransform: 'uppercase', color: scanRes.risk_level === 'HIGH' ? '#fb7185' : '#fbbf24', marginTop: '4px', display: 'inline-block' }}>
                      {scanRes.risk_level || 'LOW'}
                    </span>
                  </div>

                  <div style={{ background: '#131726', padding: '10px', borderRadius: '8px', border: '1px solid rgba(255, 255, 255, 0.04)' }}>
                    <span style={{ fontSize: '10px', color: '#64748b', display: 'block' }}>Reports</span>
                    <span className="font-mono" style={{ fontSize: '16px', fontWeight: '700', color: '#60A5FA' }}>
                      {scanRes.report_count ?? 0}
                    </span>
                  </div>

                  <div style={{ background: '#131726', padding: '10px', borderRadius: '8px', border: '1px solid rgba(255, 255, 0.04)' }}>
                    <span style={{ fontSize: '10px', color: '#64748b', display: 'block' }}>Recidivism</span>
                    <span className="font-mono" style={{ fontSize: '16px', fontWeight: '700', color: '#fbbf24' }}>
                      {scanRes.recidivism_multiplier ? `${scanRes.recidivism_multiplier}x` : '1.0x'}
                    </span>
                  </div>
                </div>

                <div style={{ marginTop: '12px', paddingTop: '12px', borderTop: '1px solid rgba(255, 255, 255, 0.05)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '10px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.04em', color: '#94a3b8' }}>Entity Dossier History ({(scanRes.matches || []).length})</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <button type="button" disabled={!(scanRes.matches && scanRes.matches.length)} onClick={() => downloadCSV(scanRes.matches, 'riskly-dossier-' + String(scanRes.normalized_value || 'entity').replace(/[^a-zA-Z0-9_-]/g, '_') + '.csv')} style={{ fontSize: '10px', background: '#10141D', color: (scanRes.matches && scanRes.matches.length) ? '#cbd5e1' : '#475569', border: '1px solid rgba(255,255,255,0.08)', padding: '2px 8px', borderRadius: '5px', cursor: (scanRes.matches && scanRes.matches.length) ? 'pointer' : 'not-allowed' }}>Export CSV</button>
                      <button type="button" disabled={!(scanRes.matches && scanRes.matches.length)} onClick={() => downloadJSON(scanRes.matches, 'riskly-dossier-' + String(scanRes.normalized_value || 'entity').replace(/[^a-zA-Z0-9_-]/g, '_') + '.json')} style={{ fontSize: '10px', background: '#10141D', color: (scanRes.matches && scanRes.matches.length) ? '#cbd5e1' : '#475569', border: '1px solid rgba(255,255,255,0.08)', padding: '2px 8px', borderRadius: '5px', cursor: (scanRes.matches && scanRes.matches.length) ? 'pointer' : 'not-allowed' }}>Export JSON</button>
                    </div>
                  </div>
                  {(scanRes.matches && scanRes.matches.length > 0) ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '210px', overflowY: 'auto' }}>
                      {scanRes.matches.map((m, i) => (
                        <div key={m.id || i} style={{ background: '#121522', border: '1px solid rgba(255,255,255,0.05)', borderRadius: '7px', padding: '8px 10px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '4px' }}>
                            <span className="font-mono" style={{ fontSize: '10px', fontWeight: '700', textTransform: 'uppercase', color: '#60A5FA' }}>{m.report_type || 'report'} Â· {m.status || 'logged'}</span>
                            <span className="font-mono" style={{ fontSize: '10px', color: '#94a3b8' }}>Risk {m.ml_risk_score ?? 0}%</span>
                          </div>
                          {m.description && <p style={{ fontSize: '11px', color: '#cbd5e1', lineHeight: '1.35', margin: '0 0 4px 0' }}>{m.description}</p>}
                          {m.evidence && <p className="font-mono" style={{ fontSize: '10px', color: '#94a3b8', margin: '0 0 4px 0' }}>Evidence: {m.evidence}</p>}
                          {m.created_at && <span className="font-mono" style={{ fontSize: '9px', color: '#64748b' }}>{m.created_at}</span>}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p style={{ fontSize: '11px', color: '#64748b', margin: 0 }}>No prior incident records found for this entity.</p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Live Ingestion Stream */}
          <div id="riskly-live-feed" className="risk-card" style={{ padding: '18px', display: 'flex', flexDirection: 'column', flex: 1, minHeight: '480px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Activity style={{ width: '15px', height: '15px', color: '#38bdf8' }} />
                <span style={{ fontSize: '12px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.04em', color: '#e2e8f0' }}>Live Ingestion Stream</span>
              </div>
              <span style={{ fontSize: '11px', color: '#64748b' }}>Real-time telemetry intake</span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '12px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <button type="button" onClick={() => { if (streamPaused) { setReports(prev => [...bufferedReports, ...prev].slice(0, 50)); setBufferedReports([]); setStreamPaused(false); } else { setStreamPaused(true); } }} style={{ fontSize: '10px', background: streamPaused ? 'rgba(245, 158, 11, 0.15)' : '#10141D', color: streamPaused ? '#fbbf24' : '#e2e8f0', border: streamPaused ? '1px solid rgba(245, 158, 11, 0.35)' : '1px solid rgba(255,255,255,0.08)', padding: '3px 9px', borderRadius: '5px', cursor: 'pointer', fontWeight: '600' }}>{streamPaused ? `Resume Stream${bufferedReports.length ? ` (+${bufferedReports.length})` : ''}` : 'Pause Stream'}</button>
                <button type="button" onClick={() => { try { if (wsRef.current) wsRef.current.close(); } catch { /* ignored */ } setWsStatus('Reconnecting'); }} style={{ fontSize: '10px', background: '#10141D', color: '#94a3b8', border: '1px solid rgba(255,255,255,0.08)', padding: '3px 8px', borderRadius: '5px', cursor: 'pointer' }}>Reconnect WS</button>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <button
                  type="button"
                  disabled={!filteredReports.length}
                  onClick={() => downloadCSV(filteredReports, 'riskly-feed-' + String(feedFilter || 'all').toLowerCase() + '.csv')}
                  style={{ fontSize: '10px', background: '#10141D', color: filteredReports.length ? '#cbd5e1' : '#475569', border: '1px solid rgba(255,255,255,0.08)', padding: '3px 8px', borderRadius: '5px', cursor: filteredReports.length ? 'pointer' : 'not-allowed' }}
                >
                  Export CSV
                </button>
                <button
                  type="button"
                  disabled={!filteredReports.length}
                  onClick={() => downloadJSON(filteredReports, 'riskly-feed-' + String(feedFilter || 'all').toLowerCase() + '.json')}
                  style={{ fontSize: '10px', background: '#10141D', color: filteredReports.length ? '#cbd5e1' : '#475569', border: '1px solid rgba(255,255,255,0.08)', padding: '3px 8px', borderRadius: '5px', cursor: filteredReports.length ? 'pointer' : 'not-allowed' }}
                >
                  Export JSON
                </button>
              </div>
            </div>
            {/* Filter Pills */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '12px', flexWrap: 'wrap', paddingBottom: '4px' }}>
              <span style={{ fontSize: '10px', color: '#64748b', marginRight: '4px' }}>Filter:</span>
              {['ALL', 'HIGH_RISK', 'fraud', 'phishing', 'impersonation', 'harassment', 'spam'].map(filterKey => (
                <button
                  key={filterKey}
                  onClick={() => setFeedFilter(filterKey)}
                  style={{
                    fontSize: '11px',
                    fontWeight: feedFilter === filterKey ? '600' : '400',
                    background: feedFilter === filterKey ? '#2563EB' : '#10141D',
                    border: '1px solid',
                    borderColor: feedFilter === filterKey ? '#3B82F6' : '#222938',
                    color: feedFilter === filterKey ? '#ffffff' : '#94a3b8',
                    padding: '3px 10px',
                    borderRadius: '6px',
                    cursor: 'pointer',
                    textTransform: 'uppercase'
                  }}
                >
                  {filterKey === 'HIGH_RISK' ? 'Critical' : filterKey}
                </button>
              ))}
            </div>

            {/* Stream Scroll Container */}
            <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '460px' }}>
              {filteredReports.length === 0 ? (
                <div style={{ margin: 'auto', textAlign: 'center', color: '#64748b', fontSize: '12px' }}>
                  Awaiting threat signals from stream...
                </div>
              ) : (
                filteredReports.map((item, idx) => {
                  const conf = VECTOR_CONFIG[(item.report_type || 'fraud').toLowerCase()] || VECTOR_CONFIG.fraud;
                  return (
                    <div 
                      key={idx}
                      onClick={() => { setSearch({ type: 'auto', value: item.contact_value }); triggerSearch(item.contact_value); }}
                      style={{
                        background: '#121522',
                        border: '1px solid rgba(255, 255, 255, 0.05)',
                        borderRadius: '8px',
                        padding: '12px 14px',
                        cursor: 'pointer',
                        transition: 'border-color 0.15s ease'
                      }}
                      onMouseEnter={(e) => e.currentTarget.style.borderColor = 'rgba(99, 102, 241, 0.4)'}
                      onMouseLeave={(e) => e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.05)'}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span className="font-mono" style={{ fontSize: '12px', fontWeight: '600', color: '#f8fafc' }}>
                            {item.contact_value}
                          </span>
                          <span style={{ fontSize: '9px', background: '#1c2236', color: '#94a3b8', padding: '1px 5px', borderRadius: '3px', textTransform: 'uppercase' }}>
                            {item.contact_type}
                          </span>
                        </div>
                        <span style={{ 
                          fontSize: '10px', 
                          fontWeight: '600', 
                          color: conf.color, 
                          background: `${conf.color}15`, 
                          border: `1px solid ${conf.color}30`, 
                          padding: '2px 7px', 
                          borderRadius: '4px',
                          textTransform: 'uppercase'
                        }}>
                          {item.report_type}
                        </span>
                      </div>

                      {item.description && (
                        <p style={{ fontSize: '12px', color: '#94a3b8', lineHeight: '1.4', marginBottom: '8px' }}>
                          {item.description}
                        </p>
                      )}

                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '10px', color: '#64748b', borderTop: '1px solid rgba(255, 255, 255, 0.04)', paddingTop: '6px' }}>
                        <span>ML Confidence: <strong style={{ color: '#cbd5e1' }}>{item.ml_risk_score ?? 0}%</strong></span>
                        <span>Urgency: <strong style={{ color: '#cbd5e1' }}>{item.urgency_level ?? 'Standard'}</strong></span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

        </div>

        {/* Column 2: Vector Analytics & Incident Submission */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          
          {/* Threat Vector Distribution */}
          <div id="riskly-analytics" className="risk-card" style={{ padding: '18px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <BarChart3 style={{ width: '15px', height: '15px', color: '#60A5FA' }} />
                <span style={{ fontSize: '12px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.04em', color: '#e2e8f0' }}>Threat Vectors</span>
              </div>
              <span className="font-mono" style={{ fontSize: '10px', color: '#64748b' }}>AGGREGATED</span>
            </div>

            {/* Stacked Proportional Spectrum */}
            <div style={{ 
              height: '8px', 
              width: '100%', 
              background: '#10141D', 
              borderRadius: '999px', 
              overflow: 'hidden', 
              display: 'flex', 
              marginBottom: '14px' 
            }}>
              {Object.keys(VECTOR_CONFIG).map(cat => {
                const count = metrics.categories?.[cat] || 0;
                const pct = ((count / totalCatReports) * 100).toFixed(1);
                if (count === 0) return null;
                return (
                  <div
                    key={cat}
                    style={{ width: `${pct}%`, background: VECTOR_CONFIG[cat].color }}
                    title={`${cat.toUpperCase()}: ${pct}%`}
                  />
                );
              })}
            </div>

            {/* Breakdown List */}
            <div className="soc-two-col-grid">
              {Object.entries(VECTOR_CONFIG).map(([cat, conf]) => {
                const count = metrics.categories?.[cat] || 0;
                const pct = Math.round((count / totalCatReports) * 100);
                return (
                  <div key={cat} style={{ background: '#121522', padding: '10px 12px', borderRadius: '8px', border: '1px solid rgba(255, 255, 255, 0.04)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <span style={{ fontSize: '11px', fontWeight: '600', color: conf.color }}>{conf.label}</span>
                      <span className="font-mono" style={{ fontSize: '10px', color: '#64748b' }}>{pct}%</span>
                    </div>
                    <span className="font-mono" style={{ fontSize: '14px', fontWeight: '700', color: '#f8fafc' }}>
                      {count.toLocaleString()}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Permission-Gated Mail & Message Fraud Scanner */}
          <div id="riskly-message-scanner" className="risk-card" style={{ padding: '18px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <ShieldAlert style={{ width: '15px', height: '15px', color: '#60A5FA' }} />
                <span style={{ fontSize: '12px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.04em', color: '#e2e8f0' }}>Mail & Message Fraud Guard</span>
              </div>
              <span className="font-mono" style={{ fontSize: '10px', color: '#94A3B8', background: '#10141D', border: '1px solid #222938', padding: '2px 7px', borderRadius: '4px' }}>PRIVACY-SAFE</span>
            </div>
            <p style={{ fontSize: '11px', color: '#64748b', marginBottom: '12px' }}>Scan SMS, email, or chat text with explicit user consent. Raw messages are not stored unless dispatched.</p>

            <form onSubmit={handleAnalyzeMessage} style={{ display: 'flex', flexDirection: 'column', gap: '9px' }}>
              <div className="soc-two-col-grid">
                <div>
                  <label style={{ fontSize: '10px', color: '#64748b', display: 'block', marginBottom: '4px', textTransform: 'uppercase' }}>Channel</label>
                  <select
                    value={msgScan.channel}
                    onChange={(e) => setMsgScan(m => ({ ...m, channel: e.target.value }))}
                    className="risk-input"
                    style={{ width: '100%', fontSize: '11px', padding: '7px 10px' }}
                  >
                    <option value="sms">SMS / Mobile</option>
                    <option value="email">Email / Mail</option>
                    <option value="chat">Chat / Messaging</option>
                    <option value="manual_paste">Manual Paste</option>
                  </select>
                </div>
                <div>
                  <label style={{ fontSize: '10px', color: '#64748b', display: 'block', marginBottom: '4px', textTransform: 'uppercase' }}>Sender (Optional)</label>
                  <input
                    type="text"
                    value={msgScan.sender}
                    onChange={(e) => setMsgScan(m => ({ ...m, sender: e.target.value }))}
                    placeholder="+919876543210 or alerts@bank.in"
                    className="risk-input font-mono"
                    style={{ width: '100%', fontSize: '11px', padding: '7px 10px' }}
                  />
                </div>
              </div>

              <div>
                <label style={{ fontSize: '10px', color: '#64748b', display: 'block', marginBottom: '4px', textTransform: 'uppercase' }}>Message / Email Content</label>
                <textarea
                  value={msgScan.content}
                  onChange={(e) => setMsgScan(m => ({ ...m, content: e.target.value }))}
                  rows={2}
                  placeholder="Paste suspicious SMS, UPI/KYC prompt, or phishing email body..."
                  className="risk-input"
                  style={{ width: '100%', fontSize: '11px', padding: '8px 10px', resize: 'none' }}
                />
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '11px', color: '#94A3B8', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={msgScan.consent_granted}
                  onChange={(e) => setMsgScan(m => ({ ...m, consent_granted: e.target.checked }))}
                />
                <span>I grant permission to analyze this message for fraud indicators</span>
              </label>

              <button
                type="submit"
                disabled={msgScanLoading}
                className="btn-steel"
                style={{ fontSize: '12px', fontWeight: '600', padding: '9px', borderRadius: '8px', cursor: 'pointer' }}
              >
                {msgScanLoading ? 'Scanning Signals...' : 'Scan Message Risk'}
              </button>
            </form>

            {msgScanErr && <p style={{ fontSize: '11px', color: '#fb7185', marginTop: '8px' }}>{msgScanErr}</p>}

            {msgScanRes && (
              <div style={{ marginTop: '12px', paddingTop: '10px', borderTop: '1px solid #222938', fontSize: '11px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <span style={{ color: '#94A3B8' }}>Risk Score: <strong className="font-mono" style={{ color: '#F8FAFC' }}>{msgScanRes.risk_score}/100</strong></span>
                  <span className="font-mono" style={{ color: msgScanRes.risk_score >= 60 ? '#fb7185' : '#60A5FA', fontWeight: '700' }}>{msgScanRes.risk_level}</span>
                </div>
                <p style={{ color: '#CBD5E1', marginBottom: '6px' }}>{msgScanRes.recommended_action}</p>
                {msgScanRes.signals_detected?.length > 0 && (
                  <p className="font-mono" style={{ fontSize: '10px', color: '#94A3B8' }}>Signals: {msgScanRes.signals_detected.join(', ')}</p>
                )}
              </div>
            )}
          </div>

          {/* Submit Fraud Incident */}
          <div id="riskly-report-incident" className="risk-card" style={{ padding: '18px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
              <AlertTriangle style={{ width: '15px', height: '15px', color: '#f59e0b' }} />
              <span style={{ fontSize: '12px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.04em', color: '#e2e8f0' }}>Dispatch Incident Log</span>
            </div>
            <p style={{ fontSize: '11px', color: '#64748b', marginBottom: '14px' }}>Inject verifiable threat data into intelligence stream.</p>

            <form onSubmit={handleReport} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div className="soc-two-col-grid">
                <div>
                  <label style={{ fontSize: '10px', color: '#64748b', display: 'block', marginBottom: '4px', textTransform: 'uppercase' }}>Target Medium</label>
                  <select
                    value={rep.contact_type}
                    onChange={(e) => setRep(r => ({ ...r, contact_type: e.target.value }))}
                    className="risk-input"
                    style={{ width: '100%', fontSize: '11px', padding: '8px 10px' }}
                  >
                    {['phone', 'email', 'upi', 'bank_account', 'url'].map(t => (
                      <option key={t} value={t}>{t.toUpperCase()}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={{ fontSize: '10px', color: '#64748b', display: 'block', marginBottom: '4px', textTransform: 'uppercase' }}>Category</label>
                  <select
                    value={rep.report_type}
                    onChange={(e) => setRep(r => ({ ...r, report_type: e.target.value }))}
                    className="risk-input"
                    style={{ width: '100%', fontSize: '11px', padding: '8px 10px' }}
                  >
                    <option value="fraud">Fraud (+30)</option>
                    <option value="phishing">Phishing (+25)</option>
                    <option value="spam">Spam (+10)</option>
                    <option value="impersonation">Impersonation (+35)</option>
                    <option value="harassment">Harassment (+20)</option>
                  </select>
                </div>
              </div>

              <div>
                <label style={{ fontSize: '10px', color: '#64748b', display: 'block', marginBottom: '4px', textTransform: 'uppercase' }}>Entity Identifier</label>
                <input
                  type="text"
                  value={rep.contact_value}
                  onChange={(e) => setRep(r => ({ ...r, contact_value: e.target.value }))}
                  placeholder="+919876543210 or user@okhdfcbank"
                  className="risk-input font-mono"
                  style={{ width: '100%', fontSize: '11px', padding: '8px 10px' }}
                />
              </div>

              <div>
                <label style={{ fontSize: '10px', color: '#64748b', display: 'block', marginBottom: '4px', textTransform: 'uppercase' }}>Incident Summary</label>
                <textarea
                  value={rep.description}
                  onChange={(e) => setRep(r => ({ ...r, description: e.target.value }))}
                  rows={2}
                  className="risk-input"
                  style={{ width: '100%', fontSize: '11px', padding: '8px 10px', resize: 'none' }}
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                style={{
                  background: '#2563EB',
                  border: '1px solid #3B82F6',
                  color: '#ffffff',
                  fontSize: '12px',
                  fontWeight: '600',
                  padding: '10px',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  marginTop: '4px',
                  boxShadow: '0 4px 12px rgba(79, 70, 229, 0.25)'
                }}
              >
                {loading ? <RefreshCw style={{ width: '14px', height: '14px', animation: 'spin 1s linear infinite' }} /> : <>
                  <Send style={{ width: '13px', height: '13px' }} />
                  <span>Transmit Report Log</span>
                </>}
              </button>

              {submitStatus.msg && (
                <p style={{ fontSize: '11px', textAlign: 'center', marginTop: '4px', color: submitStatus.err ? '#fb7185' : '#34d399' }}>
                  {submitStatus.msg}
                </p>
              )}
            </form>
          </div>

          {/* Analyst Authentication */}
          <div id="riskly-settings" className="risk-card" style={{ padding: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
              <KeyRound style={{ width: '14px', height: '14px', color: '#60A5FA' }} />
              <span style={{ fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.04em', color: '#cbd5e1' }}>Operator Credentials</span>
            </div>

            {token ? (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#121522', padding: '8px 12px', borderRadius: '6px', border: '1px solid rgba(255, 255, 255, 0.05)' }}>
                <div>
                  <span style={{ fontSize: '10px', color: '#64748b', display: 'block' }}>Signed in</span>
                  <span className="font-mono" style={{ fontSize: '11px', color: '#34d399', fontWeight: '600' }}>{currentUser ? currentUser.email + ' (' + currentUser.role + ')' : auth.email}</span>
                </div>
                <button
                  onClick={handleLogout}
                  style={{
                    background: 'transparent',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    color: '#94a3b8',
                    fontSize: '10px',
                    padding: '4px 8px',
                    borderRadius: '4px',
                    cursor: 'pointer'
                  }}
                >Revoke</button>
              </div>
            ) : (
              <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <input
                  type="email"
                  value={auth.email}
                  onChange={(e) => setAuth(a => ({ ...a, email: e.target.value }))}
                  placeholder="analyst@riskly.dev"
                  className="risk-input"
                  style={{ fontSize: '11px', padding: '7px 10px' }}
                />
                <input
                  type="password"
                  value={auth.password}
                  onChange={(e) => setAuth(a => ({ ...a, password: e.target.value }))}
                  placeholder="Password"
                  className="risk-input"
                  style={{ fontSize: '11px', padding: '7px 10px' }}
                />
                {authErr && <p style={{ fontSize: '10px', color: '#fb7185' }}>{authErr}</p>}
                <button
                  type="submit"
                  style={{
                    background: '#1e2438',
                    border: '1px solid rgba(255, 255, 255, 0.08)',
                    color: '#e2e8f0',
                    fontSize: '11px',
                    fontWeight: '600',
                    padding: '8px',
                    borderRadius: '6px',
                    cursor: 'pointer'
                  }}
                >Authenticate Session</button>
              </form>
            )}
          </div>

        </div>

      </main>
      <section className="riskly-roadmap" aria-label="Additional workspace modules">
        <article id="riskly-cases-placeholder" className="riskly-roadmap-card">
          <span className="riskly-roadmap-kicker">WORKSPACE MODULE Â· IN DEVELOPMENT</span>
          <h2>Case management</h2>
          <p>Case assignment, investigation timelines and audit history will appear here after the case and audit APIs are implemented.</p>
        </article>
        <article id="riskly-dossiers-placeholder" className="riskly-roadmap-card">
          <span className="riskly-roadmap-kicker">WORKSPACE MODULE Â· IN DEVELOPMENT</span>
          <h2>Threat dossiers</h2>
          <p>Identity dossiers will be expanded with permission-aware evidence access and sanitized shared intelligence.</p>
        </article>
      </section>
    </div>
  );
}






























