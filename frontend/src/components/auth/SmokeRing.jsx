import { useEffect, useRef } from 'react';

// Tuning knobs
const SPEED = 1.0;   // simulation speed, 1 = medium
const REACH = 1.0;   // how far the smoke extends (max about 1.0)
const BRIGHT = 1.0;  // overall brightness
const PUSH = 100;    // outward push from the border
const BUOY = 55;     // upward buoyancy of smoke
const EMIT = 2.4;    // smoke emitted along the border
const CURL = 6;      // vorticity (fine swirls)
const DRAG = 1.1;    // velocity drag
const FADE = 0.45;   // density dissipation
const SINK = 170;
const WIND = 22;    // floor drift, positive = left to right (negative flips it)
const FOG = 1.0;    // fog rolling in from the left edge (0 turns it off)    // downward settling of smoke below the card
const POOL_FRACTION = 0.16;   // pool height as a share of the page height (10%)
const POOL_MAX_WAIT = 24;     // seconds before drops start even if the pool is not yet detected as full
const POOL_FULL_LEVEL = 0.3;  // average smoke density in the pool that counts as full
const PAD = 160;     // keep in sync with auth.css

const VERT = '#version 300 es\nin vec2 a;out vec2 v;void main(){v=a*.5+.5;gl_Position=vec4(a,0.,1.);}';
const H = '#version 300 es\nprecision highp float;precision highp sampler2D;in vec2 v;out vec4 o;\n';
const C = `
uniform vec2 uSize,uHalf,uCardCenter;uniform float uRad,uTime,uDt,uPush,uBuoy,uEmit,uReach,uOff,uBot,uSink,uFloor,uPoolDepth,uWind,uFog;
float hs(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float nz(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hs(i),hs(i+vec2(1.,0.)),f.x),mix(hs(i+vec2(0.,1.)),hs(i+vec2(1.,1.)),f.x),f.y);}
float sd(vec2 p){vec2 q=abs(p)-uHalf+uRad;return length(max(q,0.))+min(max(q.x,q.y),0.)-uRad;}
float emis(vec2 p){float e=nz(p*.022+vec2(uTime*.3,-uTime*.22))+.5*nz(p*.06-vec2(uTime*.5,uTime*.4));return clamp(e*e*1.1,0.,1.3);}
vec2 nrm(vec2 p){vec2 e=vec2(2.,0.);return normalize(vec2(sd(p+e.xy)-sd(p-e.xy),sd(p+e.yx)-sd(p-e.yx))+1e-5);}
float bnd(float d){return smoothstep(20.,0.,abs(d-6.));} vec2 PP(vec2 w){return (w-.5)*uSize-uCardCenter-vec2(0.,uOff);} float dn(vec2 p){return smoothstep(.05,.7,-nrm(p).y)*smoothstep(-30.,10.,-p.y-uHalf.y);} float pool(vec2 p){return 1.-smoothstep(uFloor+uPoolDepth*.65,uFloor+uPoolDepth,p.y);}
float semis(vec2 p){float e=nz(vec2(p.x*.05+uTime*.18,uTime*.12))+.6*nz(vec2(p.x*.13-uTime*.25,uTime*.3));return pow(clamp(e*.8,0.,1.4),3.)*3.2;}
float fog(vec2 p){float lx=-.5*uSize.x-uCardCenter.x;float zone=smoothstep(uFloor+uPoolDepth*1.1,uFloor+uPoolDepth*.3,p.y)*smoothstep(uFloor-1.,uFloor+4.,p.y);return zone*smoothstep(70.,0.,p.x-lx)*uFog*(.55+.6*nz(vec2(p.y*.03,uTime*.4)));}
`;
const FS = {
  fv: C + `uniform sampler2D uVel,uDye;
void main(){vec2 p=PP(v);float d=sd(p);vec2 vel=texture(uVel,v).xy;
vel+=nrm(p)*uPush*bnd(d)*(.35+emis(p))*uDt;
float dw=dn(p);float density=texture(uDye,v).r;float pm=pool(p);vel.y+=(uBuoy*(1.-dw)-uSink*dw)*density*uDt;vel.x+=sin(p.y*.015-uTime*.9+p.x*.04)*22.*dw*density*uDt+(sign(p.x)*14.+uWind)*pm*density*uDt+sin(p.x*.018+uTime*1.4+nz(p*.025)*4.)*24.*pm*density*uDt;if(p.y<uFloor+10.)vel.y=max(vel.y,0.);
if(d<-1.)vel=vec2(0.);o=vec4(vel,0.,1.);}`,
  fd: C + `uniform sampler2D uDye;
void main(){vec2 p=PP(v);float d=sd(p);float c=texture(uDye,v).r;
c=min(c+bnd(d)*mix(emis(p),semis(p),dn(p))*uEmit*(1.+1.3*dn(p))*uDt+fog(p)*uDt,1.8);if(d<-1.)c=0.;o=vec4(c,0.,0.,1.);}`,
  cu: `uniform sampler2D uVel;uniform vec2 uTexel;
void main(){float L=texture(uVel,v-vec2(uTexel.x,0.)).y,R=texture(uVel,v+vec2(uTexel.x,0.)).y,T=texture(uVel,v+vec2(0.,uTexel.y)).x,B=texture(uVel,v-vec2(0.,uTexel.y)).x;o=vec4(.5*(R-L-T+B),0.,0.,1.);}`,
  vo: `uniform sampler2D uVel,uCurl;uniform vec2 uTexel;uniform float uDt,uCurlK;
void main(){float L=texture(uCurl,v-vec2(uTexel.x,0.)).x,R=texture(uCurl,v+vec2(uTexel.x,0.)).x,T=texture(uCurl,v+vec2(0.,uTexel.y)).x,B=texture(uCurl,v-vec2(0.,uTexel.y)).x,Cc=texture(uCurl,v).x;
vec2 f=.5*vec2(abs(T)-abs(B),abs(R)-abs(L));f/=length(f)+1e-4;f*=uCurlK*Cc;f.y*=-1.;
o=vec4(texture(uVel,v).xy+f*uDt,0.,1.);}`,
  dv: `uniform sampler2D uVel;uniform vec2 uTexel;
void main(){float L=texture(uVel,v-vec2(uTexel.x,0.)).x,R=texture(uVel,v+vec2(uTexel.x,0.)).x,T=texture(uVel,v+vec2(0.,uTexel.y)).y,B=texture(uVel,v-vec2(0.,uTexel.y)).y;o=vec4(.5*(R-L+T-B),0.,0.,1.);}`,
  pr: `uniform sampler2D uP,uDiv;uniform vec2 uTexel;
void main(){float L=texture(uP,v-vec2(uTexel.x,0.)).x,R=texture(uP,v+vec2(uTexel.x,0.)).x,T=texture(uP,v+vec2(0.,uTexel.y)).x,B=texture(uP,v-vec2(0.,uTexel.y)).x;o=vec4((L+R+T+B-texture(uDiv,v).x)*.25,0.,0.,1.);}`,
  gr: `uniform sampler2D uP,uVel;uniform vec2 uTexel;
void main(){float L=texture(uP,v-vec2(uTexel.x,0.)).x,R=texture(uP,v+vec2(uTexel.x,0.)).x,T=texture(uP,v+vec2(0.,uTexel.y)).x,B=texture(uP,v-vec2(0.,uTexel.y)).x;o=vec4(texture(uVel,v).xy-.5*vec2(R-L,T-B),0.,1.);}`,
  ad: C + `uniform sampler2D uVel,uSrc;uniform float uDiss,uFadeK;
void main(){vec2 p=PP(v);float dw=dn(p);float pm=pool(p);float loss=uDiss*(1.-.92*pm)*(1.-.72*dw);vec4 s=texture(uSrc,v-uDt*texture(uVel,v).xy/uSize)*exp(-loss*uDt);
float d=sd(p);float fade=1.-smoothstep(mix(60.*uReach,uBot*.7,dw),mix(min(160.*uReach,158.),uBot,dw),d);
fade=max(fade,pm*.995);o=s*pow(max(fade,.001),uFadeK*uDt);}`,
  dp: `uniform sampler2D uDye;uniform vec2 uTexel;uniform float uBright;
void main(){float c=texture(uDye,v).r;
float gx=texture(uDye,v+vec2(uTexel.x,0.)).r-texture(uDye,v-vec2(uTexel.x,0.)).r;
float gy=texture(uDye,v+vec2(0.,uTexel.y)).r-texture(uDye,v-vec2(0.,uTexel.y)).r;
float a=clamp((1.-exp(-c*2.4))*uBright,0.,1.);
float lit=clamp(.55+(-gx*.8+gy*.6)*1.8,0.,1.);
float kL=1.-smoothstep(.38,.74,v.x);vec3 cR=mix(vec3(.55,.68,.84),vec3(1.),clamp(lit*.7+c*.45,0.,1.));vec3 cL=mix(vec3(.27,.38,.52),vec3(.62,.73,.86),clamp(lit*.8,0.,1.));vec3 col=mix(cR,cL,kL);a=clamp(a*(1.+.45*kL),0.,1.);
o=vec4(col*a,a);}`,
};

export default function SmokeRing() {
  const ref = useRef(null);

  useEffect(() => {
    const cv = ref.current;
    const card = cv && cv.parentElement;
    if (!cv || !card) return undefined;
    const gl = cv.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false });
    if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) return undefined;

    const vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, VERT);
    gl.compileShader(vs);
    const prog = (src) => {
      const fs = gl.createShader(gl.FRAGMENT_SHADER);
      gl.shaderSource(fs, H + src);
      gl.compileShader(fs);
      const p = gl.createProgram();
      gl.attachShader(p, vs);
      gl.attachShader(p, fs);
      gl.bindAttribLocation(p, 0, 'a');
      gl.linkProgram(p);
      const cache = {};
      return { p, ok: gl.getProgramParameter(p, gl.LINK_STATUS), u: (n) => (n in cache ? cache[n] : (cache[n] = gl.getUniformLocation(p, n))) };
    };
    const P = {};
    Object.keys(FS).forEach((k) => { P[k] = prog(FS[k]); });
    if (Object.values(P).some((x) => !x.ok)) return undefined;

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    let res = [];
    const tgt = (w, h) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const f = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      const r = { t, f, w, h };
      res.push(r);
      return r;
    };
    const dbl = (w, h) => {
      const d = { rd: tgt(w, h), wr: tgt(w, h), sw() { const x = d.rd; d.rd = d.wr; d.wr = x; } };
      return d;
    };
    const run = (Pg, T, tex, val) => {
      gl.useProgram(Pg.p);
      let i = 0;
      for (const k in tex) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tex[k]); gl.uniform1i(Pg.u(k), i++); }
      for (const k in val) { const x = val[k]; const l = Pg.u(k); if (typeof x === 'number') gl.uniform1f(l, x); else gl.uniform2f(l, x[0], x[1]); }
      gl.bindFramebuffer(gl.FRAMEBUFFER, T ? T.f : null);
      gl.viewport(0, 0, T ? T.w : cv.width, T ? T.h : cv.height);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };

    let S, vel, dye, cur, div, pre, W, HT, time = 0, PB = PAD, OFF = 0, BOT = 156, cardCenterX = 0, POOLH = 210, ready = false;
    const G = () => ({ uSize: [W, HT], uHalf: [card.offsetWidth / 2, card.offsetHeight / 2], uCardCenter: [cardCenterX, 0], uRad: 20, uTime: time, uReach: REACH, uOff: OFF, uBot: BOT, uFloor: -card.offsetHeight / 2 - PB, uPoolDepth: POOLH, uWind: WIND, uFog: FOG });
    const step = (dt) => {
      time += dt;
      const g = G();
      const tx = [1 / S.sw, 1 / S.sh];
      run(P.fv, vel.wr, { uVel: vel.rd.t, uDye: dye.rd.t }, { ...g, uDt: dt, uPush: PUSH, uBuoy: BUOY, uSink: SINK }); vel.sw();
      run(P.fd, dye.wr, { uDye: dye.rd.t }, { ...g, uDt: dt, uEmit: EMIT }); dye.sw();
      run(P.cu, cur, { uVel: vel.rd.t }, { uTexel: tx });
      run(P.vo, vel.wr, { uVel: vel.rd.t, uCurl: cur.t }, { uTexel: tx, uDt: dt, uCurlK: CURL }); vel.sw();
      run(P.dv, div, { uVel: vel.rd.t }, { uTexel: tx });
      for (let i = 0; i < 18; i++) { run(P.pr, pre.wr, { uP: pre.rd.t, uDiv: div.t }, { uTexel: tx }); pre.sw(); }
      run(P.gr, vel.wr, { uP: pre.rd.t, uVel: vel.rd.t }, { uTexel: tx }); vel.sw();
      run(P.ad, vel.wr, { uVel: vel.rd.t, uSrc: vel.rd.t }, { ...g, uDt: dt, uDiss: DRAG, uFadeK: 0 }); vel.sw();
      run(P.ad, dye.wr, { uVel: vel.rd.t, uSrc: dye.rd.t }, { ...g, uDt: dt, uDiss: FADE, uFadeK: 3 }); dye.sw();
    };
    const build = () => {
      res.forEach((r) => { gl.deleteTexture(r.t); gl.deleteFramebuffer(r.f); });
      res = [];
      const scr = card.closest('.riskly-auth-screen');
      const scrRect = scr ? scr.getBoundingClientRect() : card.getBoundingClientRect(); const cardRect = card.getBoundingClientRect(); const gap = Math.max(1, scrRect.bottom - cardRect.bottom);
      PB = Math.min(Math.floor(gap), 1100);
      OFF = (PB - PAD) / 2;
      BOT = PB - 4;
      POOLH = Math.round(scrRect.height * POOL_FRACTION);
      W = Math.max(1, Math.floor(scrRect.width)); cardCenterX = cardRect.left + cardRect.width / 2 - (scrRect.left + W / 2);
      HT = card.offsetHeight + PAD + PB;
      cv.style.left = (scrRect.left - cardRect.left) + 'px';
      cv.style.top = -PAD + 'px';
      cv.style.width = W + 'px';
      cv.style.height = HT + 'px';
      const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(HT * dpr);
      const sw = Math.round(W / 4), sh = Math.round(HT / 4);
      S = { sw, sh, dw: Math.round(W / 2), dh: Math.round(HT / 2) };
      vel = dbl(sw, sh); pre = dbl(sw, sh); cur = tgt(sw, sh); div = tgt(sw, sh); dye = dbl(S.dw, S.dh);
      time = 0;
      for (let i = 0; i < (ready ? 300 : 210); i++) step(1 / 30);
      if (ready) applyDrops();
    };

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0, elapsed = 0, tick = 0, dropTimer = 0;
    const screenEl = () => card.closest('.riskly-auth-screen');
    const applyDrops = () => {
      const scr = screenEl();
      if (!scr) return;
      const target = scr.getBoundingClientRect().bottom - POOLH * 0.55;
      scr.querySelectorAll('.riskly-auth-dot.threat-fraud').forEach((d) => {
        const par = d.offsetParent;
        if (!par) return;
        const cy = par.getBoundingClientRect().top + d.offsetTop + d.offsetHeight / 2;
        d.style.setProperty('--drop', Math.max(0, Math.round(target - cy)) + 'px');
      });
    };
    const poolFull = () => {
      try {
        const row = Math.max(1, Math.round(0.5 * (POOLH / HT) * S.dh));
        const buf = new Float32Array(S.dw * 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, dye.rd.f);
        gl.readPixels(0, row, S.dw, 1, gl.RGBA, gl.FLOAT, buf);
        let sum = 0;
        for (let i = 0; i < S.dw; i++) sum += buf[i * 4];
        return sum / S.dw > POOL_FULL_LEVEL;
      } catch { return false; }
    };
    const poolWatch = (dt) => {
      elapsed += dt;
      tick += 1;
      if (tick % 20 !== 0 || elapsed < 6) return;
      if (elapsed > POOL_MAX_WAIT || poolFull()) {
        ready = true;
        const scr = screenEl();
        if (scr) scr.classList.add('is-pool-ready');
        applyDrops();
      }
    };
    let last = performance.now();
    const frame = (now) => {
      const dt = Math.max(Math.min((now - last) / 1000, 1 / 30) * SPEED, 0.001);
      last = now;
      if (!ready) poolWatch(dt);
      step(dt);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, cv.width, cv.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      run(P.dp, null, { uDye: dye.rd.t }, { uTexel: [1 / S.dw, 1 / S.dh], uBright: BRIGHT });
      if (!reduce) raf = requestAnimationFrame(frame);
    };
    build();
    frame(performance.now());
    const ro = new ResizeObserver(() => { build(); if (reduce) frame(performance.now()); });
    ro.observe(card);
    const scr0 = card.closest('.riskly-auth-screen');
    if (scr0) ro.observe(scr0);
    dropTimer = setInterval(() => { if (ready) applyDrops(); }, 2000);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(dropTimer);
      ro.disconnect();
      const s = card.closest('.riskly-auth-screen');
      if (s) s.classList.remove('is-pool-ready');
    };
  }, []);

  return <canvas ref={ref} className="riskly-smoke-canvas" aria-hidden="true" />;
}
