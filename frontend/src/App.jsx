import './styles/riskly-design-system.css';
import './styles/auth.css';
import ThreatGrid from './components/auth/ThreatGrid.jsx';
import Dashboard from './components/dashboard/Dashboard.jsx';
import ShieldField from './components/auth/ShieldField.jsx';
import { useState, useEffect, useRef } from 'react';
import { ShieldAlert } from 'lucide-react';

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

export default function App() {
  const [, setActiveSection] = useState('overview');
  const [token, setToken] = useState(() => localStorage.getItem('token') || '');
  const [currentUser, setCurrentUser] = useState(null);
  const [authChecking, setAuthChecking] = useState(
    () => Boolean(localStorage.getItem('token'))
  );
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [reports, setReports] = useState([]);
  const [wsStatus, setWsStatus] = useState('Connecting');
  const [msgScan, setMsgScan] = useState({ channel: 'sms', sender: '', subject: '', content: '', consent_granted: false });
  const [msgScanRes, setMsgScanRes] = useState(null);
  const [msgScanErr, setMsgScanErr] = useState('');
  const [msgScanLoading, setMsgScanLoading] = useState(false);

  const [metrics, setMetrics] = useState({
    total_reports: 0,
    total_identities: 0,
    high_risk_identities: 0,
    reports_per_min: 0,
    active_subscribers: 0,
    categories: {}
  });

  const [auth, setAuth] = useState({ email: '', password: '' });
  const [authErr, setAuthErr] = useState('');
  const [authMode, setAuthMode] = useState('login');
  const [registerPasswordConfirm, setRegisterPasswordConfirm] = useState('');
  const [authSuccess, setAuthSuccess] = useState('');

  const [rep, setRep] = useState({
    contact_type: 'phone',
    contact_value: '',
    report_type: 'fraud',
    description: '',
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
  const fetchReports = async () => {
    try {
      const data = await api('/reports?limit=50');
      if (Array.isArray(data)) setReports(data);
    } catch { /* ignored */ }
  };

  useEffect(() => {
    if (!currentUser) return;

    const initialTimer = setTimeout(() => {
      fetchMetrics();
      fetchReports();
    }, 0);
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

    let active = true;
    let t;
    let refreshing = false;

    const connect = () => {
      if (!active) return;

      const ws = new WebSocket(WS_BASE);
      wsRef.current = ws;
      let authenticated = false;

      ws.onopen = () => {
        if (!active) {
          ws.close();
          return;
        }

        setWsStatus('Authenticating');
        const accessToken = localStorage.getItem('token') || token;

        if (!accessToken) {
          ws.close(4401, 'Authentication required');
          return;
        }

        ws.send(JSON.stringify({ type: 'auth', token: accessToken }));
      };

      ws.onmessage = (e) => {
        if (!active) return;

        try {
          const item = JSON.parse(e.data);

          if (item.type === 'auth_success') {
            authenticated = true;
            setWsStatus('Online');
            return;
          }

          if (!authenticated) return;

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

      ws.onclose = async (event) => {
        if (!active) return;

        if (event.code === 4401 && !refreshing) {
          refreshing = true;
          setWsStatus('Refreshing session');

          try {
            const refreshToken = localStorage.getItem('refresh_token');
            if (!refreshToken) throw new Error('No refresh token');

            const refreshed = await api('/auth/refresh', 'POST', {
              refresh_token: refreshToken
            });

            if (!active) return;
            if (!refreshed.access_token) throw new Error('Refresh failed');

            localStorage.setItem('token', refreshed.access_token);
            if (refreshed.refresh_token) {
              localStorage.setItem('refresh_token', refreshed.refresh_token);
            }
            setToken(refreshed.access_token);
          } catch {
            if (!active) return;
            localStorage.removeItem('token');
            localStorage.removeItem('refresh_token');
            setToken('');
            setCurrentUser(null);
            setWsStatus('Offline');
          }
          return;
        }

        if (event.code === 4403) {
          setWsStatus('Offline');
          return;
        }

        setWsStatus('Reconnecting');
        t = setTimeout(connect, 3000);
      };

      ws.onerror = () => ws.close();
    };

    connect();

    return () => {
      active = false;
      clearTimeout(t);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [currentUser, token]);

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
    const description = rep.description.trim();
    if (!val) return setSubmitStatus({ msg: 'Please specify an entity value.', err: true });
    if (!description) return setSubmitStatus({ msg: 'Please provide an incident description.', err: true });

    setLoading(true);
    setSubmitStatus({ msg: 'Dispatching incident...', err: false });

    try {
      await api('/reports', 'POST', {
        ...rep,
        contact_value: val,
        description,
        evidence: rep.evidence.trim() || null
      }, token);

      setSubmitStatus({ msg: 'Incident report verified and logged.', err: false });
      fetchMetrics();
      fetchReports();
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
      const riskLevel = maxScore >= 80
        ? 'CRITICAL'
        : maxScore >= 60
          ? 'HIGH'
          : maxScore >= 35
            ? 'MEDIUM'
            : 'LOW';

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
                  placeholder="Create a password (8-128 characters)"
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
              Protected analyst access - Secure session verification
            </p>
          </div>
        </section>
      </main>
    );
  }

  return (
    <Dashboard
      user={currentUser}
      wsStatus={wsStatus}
      onLogout={handleLogout}
      metrics={metrics}
      reports={reports}
      filtered={filteredReports}
      feedFilter={feedFilter}
      setFeedFilter={setFeedFilter}
      streamPaused={streamPaused}
      bufferedCount={bufferedReports.length}
      onToggleStream={() => {
        if (streamPaused) {
          setReports(prev => [...bufferedReports, ...prev].slice(0, 50));
          setBufferedReports([]);
          setStreamPaused(false);
        } else {
          setStreamPaused(true);
        }
      }}
      onReconnect={() => {
        try { if (wsRef.current) wsRef.current.close(); } catch { /* ignored */ }
        setWsStatus('Reconnecting');
      }}
      search={search}
      setSearch={setSearch}
      onSearch={triggerSearch}
      scanRes={scanRes}
      scanLoading={scanLoading}
      scanErr={scanErr}
      msgScan={msgScan}
      setMsgScan={setMsgScan}
      onAnalyze={handleAnalyzeMessage}
      msgScanRes={msgScanRes}
      msgScanErr={msgScanErr}
      msgScanLoading={msgScanLoading}
      rep={rep}
      setRep={setRep}
      onReport={handleReport}
      reportLoading={loading}
      submitStatus={submitStatus}
    />
  );
}
