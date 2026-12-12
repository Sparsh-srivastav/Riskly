import { useEffect, useRef } from 'react';
import { createFieldEngine } from './fieldEngine.js';

// Full-screen canvas behind the sign-in screen. It reads the card position every frame,
// so the shield follows the card when the layout or window size changes.
export default function ShieldField() {
  const ref = useRef(null);

  useEffect(() => {
    const cv = ref.current;
    const screen = cv && cv.parentElement;
    if (!cv || !screen) return undefined;
    const ctx = cv.getContext('2d');
    if (!ctx) return undefined;

    const engine = createFieldEngine(ctx);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let dpr = 1;
    let W = 1;
    let H = 1;
    let raf = 0;
    let last = performance.now();

    const size = () => {
      const r = screen.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      W = Math.max(1, Math.round(r.width));
      H = Math.max(1, Math.round(r.height));
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      cv.style.width = W + 'px';
      cv.style.height = H + 'px';
    };

    const geom = () => {
      const card = screen.querySelector('.riskly-auth-card');
      if (!card) return null;
      const s = screen.getBoundingClientRect();
      const c = card.getBoundingClientRect();
      const vc = screen.querySelector('.riskly-auth-visual-content');
      let quiet = null;
      if (vc) {
        const q = vc.getBoundingClientRect();
        quiet = { x0: q.left - s.left, y0: q.top - s.top, x1: q.right - s.left, y1: q.bottom - s.top };
      }
      return { W, H, cx: c.left - s.left + c.width / 2, cy: c.top - s.top + c.height / 2, cw: c.width, ch: c.height, quiet, narrow: W <= 900 };
    };

    const render = (dt) => {
      const g = geom();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (!g) { ctx.clearRect(0, 0, W, H); return; }
      if (dt === 0) engine.still(g);
      else engine.frame(dt, g, W < 700 ? 0.6 : 1);
    };

    const loop = (now) => {
      const dt = (now - last) / 1000;
      last = now;
      render(dt);
      raf = requestAnimationFrame(loop);
    };

    const onMove = (e) => {
      const s = screen.getBoundingClientRect();
      engine.pointer(e.clientX - s.left, e.clientY - s.top, true);
    };
    const onLeave = () => engine.pointer(0, 0, false);
    const isField = (e) => e.target && e.target.tagName === 'INPUT';
    const onIn = (e) => { if (isField(e)) engine.setFocus(true); };
    const onOut = (e) => { if (isField(e)) engine.setFocus(false); };

    size();
    if (reduce) render(0);
    else raf = requestAnimationFrame(loop);

    const ro = new ResizeObserver(() => { size(); if (reduce) render(0); });
    ro.observe(screen);
    const card = screen.querySelector('.riskly-auth-card');
    if (card) ro.observe(card);
    screen.addEventListener('pointermove', onMove);
    screen.addEventListener('pointerleave', onLeave);
    screen.addEventListener('focusin', onIn);
    screen.addEventListener('focusout', onOut);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      screen.removeEventListener('pointermove', onMove);
      screen.removeEventListener('pointerleave', onLeave);
      screen.removeEventListener('focusin', onIn);
      screen.removeEventListener('focusout', onOut);
    };
  }, []);

  return <canvas ref={ref} className="riskly-shield-canvas" aria-hidden="true" />;
}