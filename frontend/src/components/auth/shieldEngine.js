// Riskly threat-shield simulation (Canvas 2D, no dependencies).
// Physics: a damped 1-D wave equation travels around the shield perimeter, threats are
// steered particles that collide with the shield, break into ballistic sparks (drag +
// gravity) and inject an impulse into the wave. Everything is integrated with a clamped dt.

const TAU = Math.PI * 2;
const PALETTE = [[242, 56, 56], [242, 56, 56], [255, 189, 22], [8, 124, 240], [152, 41, 232], [19, 185, 107]];
const GAP = 30;          // shield distance from the card edge (px)
const N = 320;           // samples around the shield perimeter
const CORNER = 20;       // card corner radius (px)
const WAVE_SPEED = 240;  // px/s along the shield
const WAVE_DAMP = 1.4;   // 1/s
const WAVE_SPRING = 14;  // restoring force so the membrane always returns to rest
const MAX_THREATS = 9;
const MAX_SPARKS = 420;

const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rgba = (c, a) => 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + clamp(a, 0, 1).toFixed(3) + ')';
const toward = (c, k) => [c[0] + (255 - c[0]) * k, c[1] + (255 - c[1]) * k, c[2] + (255 - c[2]) * k];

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

// Evenly spaced points (and outward normals) on a rounded rectangle, centred on the origin.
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
  const px = new Float32Array(n);
  const py = new Float32Array(n);
  const nx = new Float32Array(n);
  const ny = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = (i / n) * total;
    let k = 0;
    while (k < segs.length - 1 && s > segs[k].len) { s -= segs[k].len; k++; }
    const p = segs[k].at(clamp(s / segs[k].len, 0, 1));
    px[i] = p[0]; py[i] = p[1]; nx[i] = p[2]; ny[i] = p[3];
  }
  return { px, py, nx, ny, total };
}

export function createShieldEngine(ctx) {
  const wh = new Float32Array(N);
  const wv = new Float32Array(N);
  const ptx = new Float32Array(N);
  const pty = new Float32Array(N);
  const threats = [];
  const sparks = [];
  const flashes = [];
  const rings = [];
  let key = '';
  let P = null;
  let hw = 0, hh = 0, r = 0, c2 = 0;
  let time = 0, spawnIn = 0.8, impacts = 0;

  function ensure(g) {
    const k = Math.round(g.cw) + 'x' + Math.round(g.ch);
    if (k === key) return;
    key = k;
    hw = g.cw / 2 + GAP; hh = g.ch / 2 + GAP; r = CORNER + GAP;
    P = buildPerimeter(hw, hh, r, N);
    const cs = WAVE_SPEED / (P.total / N); // samples per second
    c2 = cs * cs;
    wh.fill(0); wv.fill(0);
    threats.length = 0; sparks.length = 0; flashes.length = 0; rings.length = 0;
  }

  function spawn(g) {
    const i = (Math.random() * N) | 0;
    const tx = g.cx + P.px[i];
    const ty = g.cy + P.py[i];
    const ang = Math.atan2(P.ny[i], P.nx[i]) + rnd(-1, 1);
    const d = rnd(380, 580);
    const sp = rnd(150, 230);
    threats.push({
      x: tx + Math.cos(ang) * d, y: ty + Math.sin(ang) * d,
      vx: -Math.cos(ang) * sp, vy: -Math.sin(ang) * sp,
      tx, ty, sp, age: 0, ph: rnd(0, TAU), m: rnd(0.8, 1.3), trail: [],
      c: PALETTE[(Math.random() * PALETTE.length) | 0],
    });
  }

  function impact(t, g) {
    const lx = t.x - g.cx;
    const ly = t.y - g.cy;
    let best = 0, bd = 1e18;
    for (let i = 0; i < N; i++) {
      const ex = P.px[i] - lx, ey = P.py[i] - ly, d2 = ex * ex + ey * ey;
      if (d2 < bd) { bd = d2; best = i; }
    }
    const nxv = P.nx[best], nyv = P.ny[best];
    const hx = g.cx + P.px[best], hy = g.cy + P.py[best];
    const amp = 34 * t.m;
    for (let k = -14; k <= 14; k++) wv[(best + k + N) % N] += amp * Math.exp(-(k * k) / 40.5);
    impacts++;

    const dot = t.vx * nxv + t.vy * nyv;
    const rx = t.vx - 2 * dot * nxv;
    const ry = t.vy - 2 * dot * nyv;
    const base = Math.atan2(ry * 0.5 + nyv * 40, rx * 0.5 + nxv * 40);
    const count = 16 + ((Math.random() * 11) | 0);
    for (let s = 0; s < count; s++) {
      const a = base + rnd(-1.15, 1.15);
      let ux = Math.cos(a), uy = Math.sin(a);
      if (ux * nxv + uy * nyv < 0.1) {
        ux += nxv * 0.8; uy += nyv * 0.8;
        const l = Math.hypot(ux, uy) || 1;
        ux /= l; uy /= l;
      }
      const sp = rnd(40, 260) * (0.5 + Math.random() * 0.7);
      const life = rnd(0.45, 1.0);
      sparks.push({ x: hx + nxv * 1.5, y: hy + nyv * 1.5, vx: ux * sp, vy: uy * sp, life, max: life, c: toward(t.c, rnd(0.1, 0.6)) });
    }
    if (sparks.length > MAX_SPARKS) sparks.splice(0, sparks.length - MAX_SPARKS);
    flashes.push({ x: hx, y: hy, age: 0, life: 0.24, c: toward(t.c, 0.5) });
    rings.push({ x: hx, y: hy, a: Math.atan2(nyv, nxv), age: 0, life: 0.7, c: toward(t.c, 0.4) });
  }

  function stepWave(dt) {
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const hs = dt / steps;
    const damp = Math.exp(-WAVE_DAMP * hs);
    for (let s = 0; s < steps; s++) {
      for (let i = 0; i < N; i++) {
        const lap = wh[(i + N - 1) % N] + wh[(i + 1) % N] - 2 * wh[i];
        wv[i] = clamp((wv[i] + (c2 * lap - WAVE_SPRING * wh[i]) * hs) * damp, -600, 600);
      }
      for (let i = 0; i < N; i++) wh[i] = clamp(wh[i] + wv[i] * hs, -16, 16);
    }
  }

  function update(dt, g, rate) {
    time += dt;
    spawnIn -= dt;
    if (spawnIn <= 0) {
      if (threats.length < MAX_THREATS) spawn(g);
      spawnIn = rnd(0.5, 1.5) / (rate || 1);
    }
    stepWave(dt);

    for (let i = threats.length - 1; i >= 0; i--) {
      const t = threats[i];
      t.age += dt;
      const ex = t.tx - t.x, ey = t.ty - t.y, dist = Math.hypot(ex, ey) || 1;
      t.sp = Math.min(t.sp * (1 + 0.35 * dt), 330);
      const k = Math.min(1, 2.4 * dt);
      const wob = Math.sin(t.age * 3 + t.ph) * 38 * dt;
      t.vx += (ex / dist * t.sp - t.vx) * k + (-ey / dist) * wob;
      t.vy += (ey / dist * t.sp - t.vy) * k + (ex / dist) * wob;
      t.x += t.vx * dt; t.y += t.vy * dt;
      t.trail.push(t.x, t.y);
      if (t.trail.length > 32) t.trail.splice(0, 2);
      if (sdRound(t.x - g.cx, t.y - g.cy, hw, hh, r) <= 0) { impact(t, g); threats.splice(i, 1); }
      else if (t.age > 14) threats.splice(i, 1);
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
  }

  function draw(g) {
    ctx.clearRect(0, 0, g.W, g.H);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalCompositeOperation = 'source-over';

    // slow protective pulse radiating outward from the shield
    const ph = (time % 8) / 8;
    if (ph < 1) {
      const off = ph * 130;
      rrPath(ctx, g.cx, g.cy, hw + off, hh + off, r + off);
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = rgba([150, 205, 245], Math.pow(1 - ph, 2) * 0.13);
      ctx.stroke();
    }

    for (let i = 0; i < N; i++) {
      const o = wh[i] + 0.9 * Math.sin(i * 0.23 + time * 1.7) + 0.55 * Math.sin(i * 0.071 - time * 1.15);
      ptx[i] = g.cx + P.px[i] + P.nx[i] * o;
      pty[i] = g.cy + P.py[i] + P.ny[i] * o;
    }
    const trace = () => {
      ctx.beginPath();
      ctx.moveTo(ptx[0], pty[0]);
      for (let i = 1; i < N; i++) ctx.lineTo(ptx[i], pty[i]);
      ctx.closePath();
    };
    trace();
    ctx.fillStyle = 'rgba(140,195,240,0.06)';
    ctx.fill();
    ctx.globalCompositeOperation = 'lighter';
    trace(); ctx.lineWidth = 14; ctx.strokeStyle = 'rgba(110,170,225,0.07)'; ctx.stroke();
    trace(); ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(140,195,240,0.13)'; ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
    trace(); ctx.lineWidth = 1.6; ctx.strokeStyle = 'rgba(205,230,250,0.85)'; ctx.stroke();

    // energy hot-spots where the shield is absorbing an impact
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

    // threats: tapered trail + glowing head
    for (const t of threats) {
      const fade = clamp(t.age / 0.6, 0, 1);
      const len = t.trail.length / 2;
      for (let k = 1; k < len; k++) {
        const f = k / len;
        ctx.beginPath();
        ctx.moveTo(t.trail[(k - 1) * 2], t.trail[(k - 1) * 2 + 1]);
        ctx.lineTo(t.trail[k * 2], t.trail[k * 2 + 1]);
        ctx.lineWidth = 0.8 + 2.4 * f;
        ctx.strokeStyle = rgba(t.c, f * 0.55 * fade);
        ctx.stroke();
      }
      ctx.globalCompositeOperation = 'lighter';
      const halo = [[12, 0.08], [7, 0.16], [4, 0.35]];
      for (const [rad, al] of halo) {
        ctx.beginPath(); ctx.arc(t.x, t.y, rad, 0, TAU);
        ctx.fillStyle = rgba(t.c, al * fade); ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.beginPath(); ctx.arc(t.x, t.y, 1.8, 0, TAU);
      ctx.fillStyle = rgba([255, 255, 255], 0.95 * fade); ctx.fill();
    }

    // sparks
    for (const s of sparks) {
      const a = s.life / s.max;
      ctx.beginPath();
      ctx.moveTo(s.x - s.vx * 0.03, s.y - s.vy * 0.03);
      ctx.lineTo(s.x, s.y);
      ctx.lineWidth = 0.8 + 1.1 * a;
      ctx.strokeStyle = rgba(s.c, a);
      ctx.stroke();
    }

    // impact flash + shock ring
    ctx.globalCompositeOperation = 'lighter';
    for (const f of flashes) {
      const a = 1 - f.age / f.life;
      for (const [rad, al] of [[26, 0.1], [14, 0.25], [6, 0.55]]) {
        ctx.beginPath(); ctx.arc(f.x, f.y, rad * (1 + f.age * 2), 0, TAU);
        ctx.fillStyle = rgba(f.c, al * a); ctx.fill();
      }
    }
    for (const rg of rings) {
      const k = rg.age / rg.life;
      ctx.beginPath();
      ctx.arc(rg.x, rg.y, 6 + k * 46, rg.a - 1.4, rg.a + 1.4);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = rgba(rg.c, Math.pow(1 - k, 2) * 0.5);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  return {
    frame(dt, g, rate) { ensure(g); update(clamp(dt, 0.0005, 0.05), g, rate); draw(g); },
    still(g) { ensure(g); draw(g); },
    stats() {
      let m = 0;
      for (let i = 0; i < N; i++) m = Math.max(m, Math.abs(wh[i]));
      return { threats: threats.length, sparks: sparks.length, impacts, maxH: m, ok: Number.isFinite(m) };
    },
    _inside(g) { return threats.map((t) => sdRound(t.x - g.cx, t.y - g.cy, hw, hh, r)); },
  };
}