// Quiet drifting network behind the dashboard. Reacts to live reports (pulse) and to scrolling (energy).
const TAU = Math.PI * 2;
const LINK = 140;
const INK = [190, 220, 246];
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rgba = (c, a) => 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + clamp(a, 0, 1).toFixed(3) + ')';

export function createAmbient(ctx) {
  let nodes = [], key = '', time = 0, energy = 0, energyT = 0, sweep = -40;
  const ripples = [];

  function ensure(W, H) {
    const k = Math.round(W) + 'x' + Math.round(H);
    if (k === key) return;
    key = k;
    const count = clamp(Math.round((W * H) / 24000), 24, 90);
    nodes = [];
    for (let i = 0; i < count; i++) nodes.push({ x: rnd(0, W), y: rnd(0, H), a: rnd(0, TAU), sp: rnd(3, 9), r: rnd(1.2, 2.4), hot: 0, c: INK });
    ripples.length = 0;
  }

  function update(dt, W, H) {
    time += dt;
    energy += (energyT - energy) * clamp(3 * dt, 0, 1);
    const mul = 1 + energy * 2.4;
    sweep += ((H + 80) / 14) * dt * mul;
    if (sweep > H + 40) sweep = -40;
    for (const n of nodes) {
      n.a += rnd(-1, 1) * 0.8 * dt;
      n.x += Math.cos(n.a) * n.sp * mul * dt; n.y += Math.sin(n.a) * n.sp * mul * dt;
      if (n.x < 0) { n.x = 0; n.a = Math.PI - n.a; } else if (n.x > W) { n.x = W; n.a = Math.PI - n.a; }
      if (n.y < 0) { n.y = 0; n.a = -n.a; } else if (n.y > H) { n.y = H; n.a = -n.a; }
      n.hot = Math.max(0, n.hot - dt / 1.8);
    }
    for (let i = ripples.length - 1; i >= 0; i--) { ripples[i].age += dt; if (ripples[i].age > 1.3) ripples.splice(i, 1); }
  }

  function draw(W, H) {
    ctx.clearRect(0, 0, W, H);
    ctx.lineCap = 'round';
    if (sweep > 0 && sweep < H) {
      ctx.beginPath(); ctx.moveTo(0, sweep); ctx.lineTo(W, sweep);
      ctx.lineWidth = 1; ctx.strokeStyle = rgba(INK, 0.06); ctx.stroke();
    }
    const L2 = LINK * LINK, lv = [[], [], []];
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j], dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy;
        if (d2 > L2) continue;
        const f = 1 - Math.sqrt(d2) / LINK;
        if (a.hot > 0 || b.hot > 0) {
          const h = Math.max(a.hot, b.hot), c = a.hot >= b.hot ? a.c : b.c;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
          ctx.lineWidth = 1; ctx.strokeStyle = rgba(c, 0.5 * h * f + 0.05); ctx.stroke();
        } else lv[f > 0.66 ? 2 : f > 0.33 ? 1 : 0].push(a.x, a.y, b.x, b.y);
      }
    }
    const AL = [0.04, 0.08, 0.14];
    for (let k = 0; k < 3; k++) {
      const b = lv[k];
      if (!b.length) continue;
      ctx.beginPath();
      for (let m = 0; m < b.length; m += 4) { ctx.moveTo(b[m], b[m + 1]); ctx.lineTo(b[m + 2], b[m + 3]); }
      ctx.lineWidth = 1; ctx.strokeStyle = rgba(INK, AL[k]); ctx.stroke();
    }
    for (const n of nodes) {
      if (n.hot > 0.02) {
        ctx.beginPath(); ctx.arc(n.x, n.y, 4 + (1 - n.hot) * 16, 0, TAU);
        ctx.lineWidth = 1.2; ctx.strokeStyle = rgba(n.c, 0.7 * n.hot); ctx.stroke();
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r + 1.2, 0, TAU);
        ctx.fillStyle = rgba(n.c, 0.4 + 0.6 * n.hot); ctx.fill();
      } else {
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, TAU);
        ctx.fillStyle = rgba(INK, 0.3); ctx.fill();
      }
    }
    for (const r of ripples) {
      const k = r.age / 1.3;
      ctx.beginPath(); ctx.arc(r.x, r.y, 8 + k * 150, 0, TAU);
      ctx.lineWidth = 1.2; ctx.strokeStyle = rgba(r.c, Math.pow(1 - k, 2) * 0.32); ctx.stroke();
    }
  }

  return {
    frame(dt, W, H) { ensure(W, H); update(clamp(dt, 0.0005, 0.05), W, H); draw(W, H); },
    still(W, H) { ensure(W, H); draw(W, H); },
    setEnergy(e) { energyT = clamp(Number(e) || 0, 0, 1); },
    pulse(c) {
      if (!nodes.length) return;
      const n = nodes[(Math.random() * nodes.length) | 0];
      n.hot = 1; n.c = Array.isArray(c) ? c : INK;
      ripples.push({ x: n.x, y: n.y, c: n.c, age: 0 });
      if (ripples.length > 8) ripples.shift();
    },
    stats() { let bad = 0; for (const n of nodes) if (!Number.isFinite(n.x + n.y)) bad++; return { nodes: nodes.length, ripples: ripples.length, bad }; },
  };
}