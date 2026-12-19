import { useEffect, useRef } from 'react';
import { createAmbient } from './ambientEngine.js';

// Fixed full-screen canvas behind the dashboard. Exposes pulse() and setEnergy() through apiRef.
export default function DashboardField({ apiRef }) {
  const ref = useRef(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return undefined;
    const ctx = cv.getContext('2d');
    if (!ctx) return undefined;
    const eng = createAmbient(ctx);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let dpr = 1;
    let W = 1;
    let H = 1;
    let raf = 0;
    let last = performance.now();

    const size = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      W = Math.max(1, window.innerWidth);
      H = Math.max(1, window.innerHeight);
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      cv.style.width = W + 'px';
      cv.style.height = H + 'px';
    };
    const render = (dt) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (dt === 0) eng.still(W, H); else eng.frame(dt, W, H);
    };
    const loop = (now) => {
      const dt = (now - last) / 1000;
      last = now;
      render(dt);
      raf = requestAnimationFrame(loop);
    };
    const onResize = () => { size(); if (reduce) render(0); };

    size();
    if (reduce) render(0); else raf = requestAnimationFrame(loop);
    window.addEventListener('resize', onResize);
    if (apiRef) apiRef.current = { pulse: (c) => eng.pulse(c), setEnergy: (e) => eng.setEnergy(e) };

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      if (apiRef) apiRef.current = null;
    };
  }, [apiRef]);

  return <canvas ref={ref} className="rd-field" aria-hidden="true" />;
}