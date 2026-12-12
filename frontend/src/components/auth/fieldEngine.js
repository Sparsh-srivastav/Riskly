// Riskly threat-intelligence field (Canvas 2D, no dependencies).
// Story: scan -> detect -> trace -> contain. A drifting network of identities covers the page,
// a scan line pings nodes, flagged nodes launch threats at the protective shield around the
// sign-in card, the shield flexes (damped wave equation) and breaks threats into sparks.

const TAU = Math.PI * 2;
const PALETTE = [[242, 56, 56], [242, 56, 56], [255, 189, 22], [8, 124, 240], [152, 41, 232], [19, 185, 107]];
const GAP = 30;
const N = 320;
const CORNER = 20;
const WAVE_SPEED = 240;
const WAVE_DAMP = 1.4;
const WAVE_SPRING = 14;
const MAX_THREATS = 7;
const MAX_SPARKS = 420;
const LINK = 150;
const CW = 286;
const CH = 58;
const INK_D = [34, 78, 120];
const INK_L = [200, 226, 248];
const BUL = '\u2022';
const DOT = '\u00b7';
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

const rnd = (a, b) => a + Math.random() * (b - a);
const ri = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const rgba = (c, a) => 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + clamp(a, 0, 1).toFixed(3) + ')';
const toward = (c, k) => [c[0] + (255 - c[0]) * k, c[1] + (255 - c[1]) * k, c[2] + (255 - c[2]) * k];
const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
// 0 over the light left half of the page, 1 over the dark right half
const tone = (g, x, y) => (g.narrow ? smooth(0.4, 0.62, y / g.H) : smooth(0.4, 0.62, x / g.W));
const ink = (t, a) => rgba(mixc(INK_D, INK_L, t), a);

const FEED = [
  () => ({ c: [242, 56, 56], title: 'Fraud call flagged', sub: '+91 9' + BUL + BUL + BUL + BUL + ' ' + BUL + BUL + ri(10, 99) + ' ' + DOT + ' ' + ri(8, 64) + ' reports', tag: 'FLAGGED' }),
  () => ({ c: [255, 189, 22], title: 'Phishing link blocked', sub: 'secure-kyc-update.in ' + DOT + ' ' + ri(3, 40) + ' reports', tag: 'BLOCKED' }),
  () => ({ c: [8, 124, 240], title: 'UPI impersonation detected', sub: 'pay-support' + BUL + BUL + '@upi ' + DOT + ' ' + ri(2, 30) + ' reports', tag: 'FLAGGED' }),
  () => ({ c: [152, 41, 232], title: 'Harassment network linked', sub: ri(2, 9) + ' identities ' + DOT + ' 1 cluster', tag: 'LINKED' }),
  () => ({ c: [19, 185, 107], title: 'Spam campaign contained', sub: ri(400, 2400) + ' messages intercepted', tag: 'CONTAINED' }),
  () => ({ c: [76, 154, 201], title: 'Message scan complete', sub: 'Risk ' + ri(72, 98) + ' ' + DOT + ' block recommended', tag: 'SCANNED' }),
];
const SLOTS = [[0.31, 0], [0.6, 0], [0.035, 1], [0.3, 1], [0.6, 1]]; // [x fraction, 0 = top row / 1 = bottom row]

function sdRound(x, y, hw, hh, r) {
  const qx = Math.abs(x) - hw + r;
  const qy = Math.abs(y) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function rrPath(ctx, cx, cy, hw, hh, r) {
  ctx.beginPath();
  ctx.moveTo(cx - hw + r, cy - hh);
  ctx.arcTo(cx + hw, cy - hh, cx + hw, cy + hh, r);
  ctx.arcTo(cx + hw, cy + hh, cx - hw, cy + hh, r);
  ctx.arcTo(cx - hw, cy + hh, cx - hw, cy - hh, r);
  ctx.arcTo(cx - hw, cy - hh, cx + hw, cy - hh, r);
  ctx.closePath();
}

function buildPerimeter(hw, hh, r, n) {
  const sx = Math.max(hw - r, 1);
  const sy = Math.max(hh - r, 1);
  const q = (Math.PI * r) / 2;
  const arc = (cx, cy, a0) => (t) => {
    const a = a0 + (t * Math.PI) / 2;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a), Math.cos(a), Math.sin(a)];
  };
  const segs = [
    { len: 2 * sx, at: (t) => [-sx + 2 * sx * t, -hh, 0, -1] },
    { len: q, at: arc(sx, -sy, -Math.PI / 2) },
    { len: 2 * sy, at: (t) => [hw, -sy + 2 * sy * t, 1, 0] },
    { len: q, at: arc(sx, sy, 0) },
    { len: 2 * sx, at: (t) => [sx - 2 * sx * t, hh, 0, 1] },
    { len: q, at: arc(-sx, sy, Math.PI / 2) },
    { len: 2 * sy, at: (t) => [-hw, sy - 2 * sy * t, -1, 0] },
    { len: q, at: arc(-sx, -sy, Math.PI) },
  ];
  const total = segs.reduce((s, g) => s + g.len, 0);
  const px = new Float32Array(n), py = new Float32Array(n), nx = new Float32Array(n), ny = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = (i / n) * total;
    let k = 0;
    while (k < segs.length - 1 && s > segs[k].len) { s -= segs[k].len; k++; }
    const p = segs[k].at(clamp(s / segs[k].len, 0, 1));
    px[i] = p[0]; py[i] = p[1]; nx[i] = p[2]; ny[i] = p[3];
  }
  return { px, py, nx, ny, total };
}

export function createFieldEngine(ctx) {
  const wh = new Float32Array(N), wv = new Float32Array(N), ptx = new Float32Array(N), pty = new Float32Array(N);
  const threats = [], sparks = [], flashes = [], rings = [], cards = [], spikeQ = [];
  const ptr = { x: 0, y: 0, on: false };
  const buckets = [];
  for (let i = 0; i < 12; i++) buckets.push([]);
  let nodes = [], P = null, ecg = new Float32Array(8);
  let skey = '', wkey = '';
  let hw = 0, hh = 0, r = 0, c2 = 0;
  let time = 0, flagIn = 1.2, cardIn = 1.5, impacts = 0, sweepY = -40;
  let focus = 0, focusT = 0, comet = 0, ecgPx = 0, ecgPh = 0;

  function ensure(g) {
    const k = Math.round(g.cw) + 'x' + Math.round(g.ch);
    if (k !== skey) {
      skey = k;
      hw = g.cw / 2 + GAP; hh = g.ch / 2 + GAP; r = CORNER + GAP;
      P = buildPerimeter(hw, hh, r, N);
      const cs = WAVE_SPEED / (P.total / N);
      c2 = cs * cs;
      wh.fill(0); wv.fill(0);
      threats.length = 0; sparks.length = 0; flashes.length = 0; rings.length = 0;
      for (const n of nodes) if (n.st === 1) n.st = 0;
    }
    const w = Math.round(g.W) + 'x' + Math.round(g.H);
    if (w !== wkey) {
      wkey = w;
      const count = g.W < 700 ? 34 : clamp(Math.round((g.W * g.H) / 17000), 40, 120);
      nodes = [];
      for (let tries = 0; nodes.length < count && tries < count * 30; tries++) {
        const x = rnd(0, g.W), y = rnd(0, g.H);
        if (sdRound(x - g.cx, y - g.cy, hw + 18, hh + 18, r + 18) < 0) continue;
        let ok = true;
        for (const n of nodes) { if ((n.x - x) * (n.x - x) + (n.y - y) * (n.y - y) < 2116) { ok = false; break; } }
        if (ok) nodes.push({ x, y, a: rnd(0, TAU), sp: rnd(4, 11), r: rnd(1.5, 2.7), st: 0, tm: 0, ping: 0, cat: 0, ph: rnd(0, TAU), launched: false });
      }
      threats.length = 0; cards.length = 0;
      ecg = new Float32Array(Math.ceil(g.W / 4) + 3);
    }
  }

  function nearestSample(lx, ly) {
    let best = 0, bd = 1e18;
    for (let i = 0; i < N; i++) {
      const ex = P.px[i] - lx, ey = P.py[i] - ly, d2 = ex * ex + ey * ey;
      if (d2 < bd) { bd = d2; best = i; }
    }
    return best;
  }

  function flag(n) { n.st = 1; n.tm = 0; n.launched = false; n.cat = (Math.random() * PALETTE.length) | 0; n.ping = 1; }

  function launch(n, g) {
    if (threats.length >= MAX_THREATS) { n.tm = 0.5; return; }
    const i = nearestSample(n.x - g.cx, n.y - g.cy);
    const tx = g.cx + P.px[i], ty = g.cy + P.py[i];
    const dx = tx - n.x, dy = ty - n.y, dist = Math.hypot(dx, dy) || 1, sp = rnd(170, 250);
    n.launched = true;
    threats.push({ x: n.x, y: n.y, vx: (dx / dist) * sp, vy: (dy / dist) * sp, tx, ty, sp, age: 0, ph: rnd(0, TAU), m: rnd(0.8, 1.3), trail: [], c: PALETTE[n.cat], node: n });
  }

  function impact(t, g) {
    const best = nearestSample(t.x - g.cx, t.y - g.cy);
    const nxv = P.nx[best], nyv = P.ny[best];
    const hx = g.cx + P.px[best], hy = g.cy + P.py[best];
    const amp = 34 * t.m;
    for (let k = -14; k <= 14; k++) wv[(best + k + N) % N] += amp * Math.exp(-(k * k) / 40.5);
    impacts++;
    if (spikeQ.length < 40) spikeQ.push(0.25, 0.95, -0.55, 0.3, -0.1);
    if (t.node) { t.node.st = 2; t.node.tm = 0; t.node.launched = false; }
    const dot = t.vx * nxv + t.vy * nyv;
    const rx = t.vx - 2 * dot * nxv, ry = t.vy - 2 * dot * nyv;
    const base = Math.atan2(ry * 0.5 + nyv * 40, rx * 0.5 + nxv * 40);
    const count = 16 + ((Math.random() * 11) | 0);
    for (let s = 0; s < count; s++) {
      const a = base + rnd(-1.15, 1.15);
      let ux = Math.cos(a), uy = Math.sin(a);
      if (ux * nxv + uy * nyv < 0.1) { ux += nxv * 0.8; uy += nyv * 0.8; const l = Math.hypot(ux, uy) || 1; ux /= l; uy /= l; }
      const sp = rnd(40, 260) * (0.5 + Math.random() * 0.7), life = rnd(0.45, 1.0);
      sparks.push({ x: hx + nxv * 1.5, y: hy + nyv * 1.5, vx: ux * sp, vy: uy * sp, life, max: life, c: toward(t.c, rnd(0.1, 0.6)) });
    }
    if (sparks.length > MAX_SPARKS) sparks.splice(0, sparks.length - MAX_SPARKS);
    flashes.push({ x: hx, y: hy, age: 0, life: 0.24, c: toward(t.c, 0.5) });
    rings.push({ x: hx, y: hy, a: Math.atan2(nyv, nxv), age: 0, life: 0.7, c: toward(t.c, 0.4) });
  }

  function stepWave(dt) {
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const hs = dt / steps, damp = Math.exp(-WAVE_DAMP * hs);
    for (let s = 0; s < steps; s++) {
      for (let i = 0; i < N; i++) {
        const lap = wh[(i + N - 1) % N] + wh[(i + 1) % N] - 2 * wh[i];
        wv[i] = clamp((wv[i] + (c2 * lap - WAVE_SPRING * wh[i]) * hs) * damp, -600, 600);
      }
      for (let i = 0; i < N; i++) wh[i] = clamp(wh[i] + wv[i] * hs, -16, 16);
    }
  }

  function spawnCard(g) {
    if (g.W < 1000 || cards.length >= 3) return;
    const q = g.quiet, s0 = Math.floor(Math.random() * SLOTS.length);
    for (let o = 0; o < SLOTS.length; o++) {
      const sl = (s0 + o) % SLOTS.length;
      if (cards.some((c) => c.slot === sl)) continue;
      const x = SLOTS[sl][0] * g.W, y = SLOTS[sl][1] ? g.H - CH - 70 : 36;
      if (x + CW > g.W - 16 || y + CH > g.H - 64) continue;
      if (q && x < q.x1 + 16 && x + CW > q.x0 - 16 && y < q.y1 + 16 && y + CH > q.y0 - 16) continue;
      if (x < g.cx + hw + 110 && x + CW > g.cx - hw - 110 && y < g.cy + hh + 110 && y + CH > g.cy - hh - 110) continue;
      const f = FEED[(Math.random() * FEED.length) | 0]();
      cards.push({ slot: sl, x, y, age: 0, life: 6.5, t: tone(g, x + CW / 2, y + CH / 2), f });
      return;
    }
  }

  function update(dt, g, rate) {
    time += dt;
    focus += (focusT - focus) * clamp(4 * dt, 0, 1);
    comet = (comet + (38 + 52 * focus) * dt) % N;
    stepWave(dt);

    // scan line sweeping down the page
    const prevY = sweepY;
    sweepY += ((g.H + 80) / 12) * dt;
    if (sweepY > g.H + 40) sweepY = -40;
    let flagged = 0;
    for (const n of nodes) if (n.st === 1) flagged++;

    flagIn -= dt;
    if (flagIn <= 0) {
      flagIn = rnd(1.6, 3.4) / (rate || 1);
      if (flagged < 4) {
        for (let k = 0; k < 14; k++) {
          const n = nodes[(Math.random() * nodes.length) | 0];
          if (!n || n.st !== 0) continue;
          const d = sdRound(n.x - g.cx, n.y - g.cy, hw, hh, r);
          if (d < 120 || d > 1100) continue;
          flag(n); flagged++; break;
        }
      }
    }

    for (const n of nodes) {
      n.a += rnd(-1, 1) * 0.9 * dt;
      n.x += Math.cos(n.a) * n.sp * dt; n.y += Math.sin(n.a) * n.sp * dt;
      if (n.x < 0) { n.x = 0; n.a = Math.PI - n.a; } else if (n.x > g.W) { n.x = g.W; n.a = Math.PI - n.a; }
      if (n.y < 0) { n.y = 0; n.a = -n.a; } else if (n.y > g.H) { n.y = g.H; n.a = -n.a; }
      const lx = n.x - g.cx, ly = n.y - g.cy, sd = sdRound(lx, ly, hw + 16, hh + 16, r + 16);
      if (sd < 0) { const l = Math.hypot(lx, ly) || 1; n.x += (lx / l) * (-sd + 1); n.y += (ly / l) * (-sd + 1); n.a = Math.atan2(ly, lx); }
      if (ptr.on) {
        const dx = n.x - ptr.x, dy = n.y - ptr.y, d = Math.hypot(dx, dy);
        if (d < 130 && d > 0.5) { const f = (1 - d / 130) * 70 * dt; n.x += (dx / d) * f; n.y += (dy / d) * f; }
      }
      if (prevY < n.y && n.y <= sweepY) {
        n.ping = 1;
        if (n.st === 0 && flagged < 4 && Math.random() < 0.1) { flag(n); flagged++; }
      }
      n.ping = Math.max(0, n.ping - 1.8 * dt);
      n.tm += dt;
      if (n.st === 1 && !n.launched && n.tm > 0.9) launch(n, g);
      else if (n.st === 2 && n.tm > 3.2) n.st = 0;
    }

    for (let i = threats.length - 1; i >= 0; i--) {
      const t = threats[i];
      t.age += dt;
      const ex = t.tx - t.x, ey = t.ty - t.y, dist = Math.hypot(ex, ey) || 1;
      t.sp = Math.min(t.sp * (1 + 0.35 * dt), 330);
      const k = Math.min(1, 2.4 * dt), wob = Math.sin(t.age * 3 + t.ph) * 38 * dt;
      t.vx += ((ex / dist) * t.sp - t.vx) * k + (-ey / dist) * wob;
      t.vy += ((ey / dist) * t.sp - t.vy) * k + (ex / dist) * wob;
      t.x += t.vx * dt; t.y += t.vy * dt;
      t.trail.push(t.x, t.y);
      if (t.trail.length > 32) t.trail.splice(0, 2);
      if (sdRound(t.x - g.cx, t.y - g.cy, hw, hh, r) <= 0) { impact(t, g); threats.splice(i, 1); }
      else if (t.age > 14) { if (t.node && t.node.st === 1) t.node.st = 0; threats.splice(i, 1); }
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.life -= dt;
      if (s.life <= 0) { sparks.splice(i, 1); continue; }
      const drag = Math.exp(-2.2 * dt);
      s.vx *= drag; s.vy = s.vy * drag + 140 * dt;
      s.x += s.vx * dt; s.y += s.vy * dt;
    }
    for (let i = flashes.length - 1; i >= 0; i--) { flashes[i].age += dt; if (flashes[i].age >= flashes[i].life) flashes.splice(i, 1); }
    for (let i = rings.length - 1; i >= 0; i--) { rings[i].age += dt; if (rings[i].age >= rings[i].life) rings.splice(i, 1); }

    cardIn -= dt;
    if (cardIn <= 0) { spawnCard(g); cardIn = rnd(2.2, 4.2); }
    for (let i = cards.length - 1; i >= 0; i--) { cards[i].age += dt; if (cards[i].age > cards[i].life) cards.splice(i, 1); }

    ecgPx += 70 * dt;
    while (ecgPx >= 4) {
      ecgPx -= 4;
      ecg.copyWithin(0, 1);
      ecgPh += 0.35;
      ecg[ecg.length - 1] = (spikeQ.length ? spikeQ.shift() : 0) + 0.05 * Math.sin(ecgPh) + (Math.random() - 0.5) * 0.04;
    }
  }

  function drawCard(c) {
    const a = smooth(0, 0.5, c.age) * (1 - smooth(c.life - 0.6, c.life, c.age));
    if (a <= 0.01) return;
    const x = c.x, y = c.y + (1 - smooth(0, 0.6, c.age)) * 14, light = c.t < 0.5;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.shadowBlur = 18;
    ctx.shadowColor = light ? 'rgba(20,50,90,0.18)' : 'rgba(0,10,25,0.45)';
    rrPath(ctx, x + CW / 2, y + CH / 2, CW / 2, CH / 2, 12);
    ctx.fillStyle = light ? 'rgba(255,255,255,0.86)' : 'rgba(8,22,40,0.74)';
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 1;
    ctx.strokeStyle = light ? 'rgba(37,84,128,0.16)' : 'rgba(170,212,245,0.26)';
    ctx.stroke();
    ctx.beginPath(); ctx.arc(x + 22, y + CH / 2, 9, 0, TAU);
    ctx.fillStyle = rgba(c.f.c, 0.16); ctx.fill();
    ctx.beginPath(); ctx.arc(x + 22, y + CH / 2, 4.5, 0, TAU);
    ctx.fillStyle = rgba(c.f.c, 1); ctx.fill();
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.font = '600 13px ' + FONT;
    ctx.fillStyle = light ? 'rgb(20,40,64)' : 'rgb(230,241,250)';
    ctx.fillText(c.f.title, x + 42, y + 25, CW - 112);
    ctx.font = '500 11.5px ' + FONT;
    ctx.fillStyle = light ? 'rgb(78,104,130)' : 'rgb(150,180,208)';
    ctx.fillText(c.f.sub, x + 42, y + 43, CW - 60);
    ctx.textAlign = 'right';
    ctx.font = '700 9.5px ' + FONT;
    ctx.fillStyle = rgba(light ? mixc(c.f.c, [0, 0, 0], 0.25) : c.f.c, 1);
    ctx.fillText(c.f.tag, x + CW - 14, y + 24);
    ctx.restore();
  }

  function draw(g) {
    ctx.clearRect(0, 0, g.W, g.H);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalCompositeOperation = 'source-over';
    const q = g.quiet;
    const quiet = (x, y) => {
      if (!q) return 1;
      const dx = Math.max(q.x0 - x, 0, x - q.x1), dy = Math.max(q.y0 - y, 0, y - q.y1);
      return 0.3 + 0.7 * smooth(0, 70, Math.hypot(dx, dy));
    };

    // signal line along the bottom (a spike for every neutralised threat)
    const M = ecg.length, base = g.H - 30;
    const gr = ctx.createLinearGradient(0, 0, g.W, 0);
    for (const f of [0, 0.4, 0.5, 0.62, 1]) gr.addColorStop(f, ink(tone(g, f * g.W, g.H * 0.95), 0.5));
    ctx.beginPath();
    for (let i = 0; i < M; i++) { const x = i * 4 - ecgPx, y = base - ecg[i] * 24; if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
    ctx.lineWidth = 1.4; ctx.strokeStyle = gr; ctx.stroke();

    // scan line
    if (sweepY > 0 && sweepY < g.H) {
      const t = tone(g, g.W * 0.5, sweepY);
      ctx.beginPath(); ctx.moveTo(0, sweepY); ctx.lineTo(g.W, sweepY);
      ctx.lineWidth = 1; ctx.strokeStyle = ink(t, 0.1); ctx.stroke();
    }

    // network edges, batched into 12 paths (tone x opacity)
    for (const b of buckets) b.length = 0;
    const L2 = LINK * LINK;
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j], dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy;
        if (d2 > L2) continue;
        if (a.st === 1 || b.st === 1) continue;
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        const al = (1 - Math.sqrt(d2) / LINK) * 0.3 * quiet(mx, my);
        const ab = al > 0.16 ? 2 : al > 0.08 ? 1 : 0;
        buckets[Math.round(tone(g, mx, my) * 3) * 3 + ab].push(a.x, a.y, b.x, b.y);
      }
    }
    const ALPHA = [0.08, 0.15, 0.26];
    ctx.lineWidth = 1;
    for (let k = 0; k < 12; k++) {
      const b = buckets[k];
      if (!b.length) continue;
      ctx.beginPath();
      for (let m = 0; m < b.length; m += 4) { ctx.moveTo(b[m], b[m + 1]); ctx.lineTo(b[m + 2], b[m + 3]); }
      ctx.strokeStyle = ink((k / 3 | 0) / 3, ALPHA[k % 3]);
      ctx.stroke();
    }

    // traced connections of flagged nodes, with data packets travelling outward
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      if (a.st !== 1) continue;
      const col = PALETTE[a.cat];
      for (let j = 0; j < nodes.length; j++) {
        if (j === i) continue;
        const b = nodes[j], dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
        if (d2 > L2 * 1.4) continue;
        const d = Math.sqrt(d2), f = 1 - d / (LINK * 1.18);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
        ctx.lineWidth = 1; ctx.strokeStyle = rgba(col, 0.42 * f); ctx.stroke();
        const p = (time * 0.7 + j * 0.37) % 1;
        ctx.beginPath(); ctx.arc(a.x + dx * p, a.y + dy * p, 1.8, 0, TAU);
        ctx.fillStyle = rgba(toward(col, 0.3), 0.85 * f); ctx.fill();
      }
    }

    // nodes
    for (const n of nodes) {
      const t = tone(g, n.x, n.y), qa = Math.max(quiet(n.x, n.y), 0.45);
      if (n.st === 1) {
        const col = PALETTE[n.cat], k = clamp(n.tm / 0.9, 0, 1), rad = 22 - 13 * k;
        ctx.beginPath(); ctx.arc(n.x, n.y, rad, 0, TAU);
        ctx.lineWidth = 1.3; ctx.strokeStyle = rgba(col, 0.9); ctx.stroke();
        for (let s = 0; s < 4; s++) {
          const a = s * (TAU / 4) + time * 1.2;
          ctx.beginPath(); ctx.moveTo(n.x + Math.cos(a) * (rad + 3), n.y + Math.sin(a) * (rad + 3)); ctx.lineTo(n.x + Math.cos(a) * (rad + 8), n.y + Math.sin(a) * (rad + 8));
          ctx.stroke();
        }
        const pu = (time * 1.4 + n.ph) % 1;
        ctx.beginPath(); ctx.arc(n.x, n.y, 8 + pu * 22, 0, TAU);
        ctx.lineWidth = 1; ctx.strokeStyle = rgba(col, 0.3 * (1 - pu)); ctx.stroke();
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r + 1.4, 0, TAU);
        ctx.fillStyle = rgba(col, 1); ctx.fill();
      } else if (n.st === 2) {
        const k = clamp(n.tm / 3.2, 0, 1), col = [76, 154, 201];
        ctx.beginPath(); ctx.arc(n.x, n.y, 5 + 16 * smooth(0, 0.5, k), 0, TAU);
        ctx.lineWidth = 1.2; ctx.strokeStyle = rgba(col, 0.7 * (1 - k)); ctx.stroke();
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r + 0.6, 0, TAU);
        ctx.fillStyle = rgba(col, 0.95 - 0.35 * k); ctx.fill();
      } else {
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, TAU);
        ctx.fillStyle = ink(t, 0.55 * qa); ctx.fill();
      }
      if (n.ping > 0.02) {
        ctx.beginPath(); ctx.arc(n.x, n.y, 4 + (1 - n.ping) * 14, 0, TAU);
        ctx.lineWidth = 1; ctx.strokeStyle = ink(t, 0.45 * n.ping * qa); ctx.stroke();
      }
    }

    // cursor lens
    if (ptr.on) {
      const t = tone(g, ptr.x, ptr.y);
      ctx.beginPath(); ctx.arc(ptr.x, ptr.y, 110, 0, TAU);
      ctx.lineWidth = 1; ctx.strokeStyle = ink(t, 0.14); ctx.stroke();
      for (const n of nodes) {
        const d = Math.hypot(n.x - ptr.x, n.y - ptr.y);
        if (d > 110) continue;
        ctx.beginPath(); ctx.moveTo(ptr.x, ptr.y); ctx.lineTo(n.x, n.y);
        ctx.strokeStyle = ink(t, (1 - d / 110) * 0.38); ctx.stroke();
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r + 2.2, 0, TAU);
        ctx.strokeStyle = ink(t, (1 - d / 110) * 0.55); ctx.stroke();
      }
    }

    for (const c of cards) drawCard(c, g);

    // outward protective pulse
    const ph = (time % 8) / 8;
    const off = ph * 130;
    rrPath(ctx, g.cx, g.cy, hw + off, hh + off, r + off);
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = rgba([150, 205, 245], Math.pow(1 - ph, 2) * 0.13);
    ctx.stroke();

    // shield membrane
    for (let i = 0; i < N; i++) {
      const o = wh[i] + 0.9 * Math.sin(i * 0.23 + time * 1.7) + 0.55 * Math.sin(i * 0.071 - time * 1.15);
      ptx[i] = g.cx + P.px[i] + P.nx[i] * o;
      pty[i] = g.cy + P.py[i] + P.ny[i] * o;
    }
    const trace = () => { ctx.beginPath(); ctx.moveTo(ptx[0], pty[0]); for (let i = 1; i < N; i++) ctx.lineTo(ptx[i], pty[i]); ctx.closePath(); };
    trace(); ctx.fillStyle = 'rgba(140,195,240,0.06)'; ctx.fill();
    ctx.globalCompositeOperation = 'lighter';
    trace(); ctx.lineWidth = 14 + 4 * focus; ctx.strokeStyle = rgba([110, 170, 225], 0.07 + 0.04 * focus); ctx.stroke();
    trace(); ctx.lineWidth = 6; ctx.strokeStyle = rgba([140, 195, 240], 0.13 + 0.06 * focus); ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
    trace(); ctx.lineWidth = 1.6 + 0.5 * focus; ctx.strokeStyle = rgba([205, 230, 250], 0.85 + 0.15 * focus); ctx.stroke();

    // light travelling around the shield (faster while a form field is focused)
    ctx.globalCompositeOperation = 'lighter';
    const c0 = Math.floor(comet);
    for (let k = 0; k < 20; k++) {
      const i = (c0 - k + N) % N, j = (i + 1) % N, f = 1 - k / 20;
      ctx.beginPath(); ctx.moveTo(ptx[i], pty[i]); ctx.lineTo(ptx[j], pty[j]);
      ctx.lineWidth = 3.4; ctx.strokeStyle = rgba([230, 244, 255], f * f * (0.4 + 0.4 * focus)); ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';

    for (let i = 0; i < N; i++) {
      const e = Math.min(1, Math.abs(wh[i]) / 5 + Math.abs(wv[i]) / 120);
      if (e < 0.2) continue;
      const j = (i + 1) % N;
      ctx.globalCompositeOperation = 'lighter';
      ctx.beginPath(); ctx.moveTo(ptx[i], pty[i]); ctx.lineTo(ptx[j], pty[j]);
      ctx.lineWidth = 9; ctx.strokeStyle = rgba([150, 205, 250], e * 0.3); ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
      ctx.beginPath(); ctx.moveTo(ptx[i], pty[i]); ctx.lineTo(ptx[j], pty[j]);
      ctx.lineWidth = 2.4; ctx.strokeStyle = rgba([255, 255, 255], e); ctx.stroke();
    }

    // threats
    for (const t of threats) {
      const fade = clamp(t.age / 0.6, 0, 1), len = t.trail.length / 2;
      for (let k = 1; k < len; k++) {
        const f = k / len;
        ctx.beginPath(); ctx.moveTo(t.trail[(k - 1) * 2], t.trail[(k - 1) * 2 + 1]); ctx.lineTo(t.trail[k * 2], t.trail[k * 2 + 1]);
        ctx.lineWidth = 0.8 + 2.4 * f; ctx.strokeStyle = rgba(t.c, f * 0.6 * fade); ctx.stroke();
      }
      ctx.globalCompositeOperation = 'lighter';
      for (const [rad, al] of [[12, 0.08], [7, 0.16], [4, 0.35]]) {
        ctx.beginPath(); ctx.arc(t.x, t.y, rad, 0, TAU); ctx.fillStyle = rgba(t.c, al * fade); ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.beginPath(); ctx.arc(t.x, t.y, 1.8, 0, TAU); ctx.fillStyle = rgba([255, 255, 255], 0.95 * fade); ctx.fill();
    }
    for (const s of sparks) {
      const a = s.life / s.max;
      ctx.beginPath(); ctx.moveTo(s.x - s.vx * 0.03, s.y - s.vy * 0.03); ctx.lineTo(s.x, s.y);
      ctx.lineWidth = 0.8 + 1.1 * a; ctx.strokeStyle = rgba(s.c, a); ctx.stroke();
    }
    ctx.globalCompositeOperation = 'lighter';
    for (const f of flashes) {
      const a = 1 - f.age / f.life;
      for (const [rad, al] of [[26, 0.1], [14, 0.25], [6, 0.55]]) {
        ctx.beginPath(); ctx.arc(f.x, f.y, rad * (1 + f.age * 2), 0, TAU); ctx.fillStyle = rgba(f.c, al * a); ctx.fill();
      }
    }
    for (const rg of rings) {
      const k = rg.age / rg.life;
      ctx.beginPath(); ctx.arc(rg.x, rg.y, 6 + k * 46, rg.a - 1.4, rg.a + 1.4);
      ctx.lineWidth = 1.5; ctx.strokeStyle = rgba(rg.c, Math.pow(1 - k, 2) * 0.5); ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  return {
    frame(dt, g, rate) { ensure(g); update(clamp(dt, 0.0005, 0.05), g, rate); draw(g); },
    still(g) { ensure(g); draw(g); },
    pointer(x, y, on) { ptr.x = x; ptr.y = y; ptr.on = !!on; },
    setFocus(on) { focusT = on ? 1 : 0; },
    stats() {
      let m = 0, f = 0, c = 0, bad = 0;
      for (let i = 0; i < N; i++) m = Math.max(m, Math.abs(wh[i]));
      for (const n of nodes) { if (n.st === 1) f++; if (n.st === 2) c++; if (!Number.isFinite(n.x + n.y)) bad++; }
      return { nodes: nodes.length, flagged: f, contained: c, threats: threats.length, sparks: sparks.length, cards: cards.length, impacts, maxH: m, badNodes: bad, ok: Number.isFinite(m) && bad === 0 };
    },
    _cards() { return cards.map((k) => ({ x: k.x, y: k.y })); },
    _inside(g) { return threats.map((t) => sdRound(t.x - g.cx, t.y - g.cy, hw, hh, r)); },
  };
}
