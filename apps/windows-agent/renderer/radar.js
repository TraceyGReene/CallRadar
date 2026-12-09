// Shared radar drawing + accelerating sonar playback. No network, no personal data on the radar.
(function () {
  const TAU = Math.PI * 2;
  const hash = (n) => { n = Math.imul(n ^ (n >>> 16), 0x45d0f3b); n = Math.imul(n ^ (n >>> 16), 0x45d0f3b); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  // Stable decorative positions derived from the call id only (never from candidate data).
  function contactsFrom(calls) {
    const list = (calls && calls.length ? calls : [{ id: 11 }, { id: 23 }, { id: 37 }]);
    return list.slice(0, 12).map((c) => ({ a: hash((Number(c.id) || 1) * 2 + 1) * TAU, r: 0.22 + hash((Number(c.id) || 1) * 2 + 2) * 0.66, hit: -1e9 }));
  }
  function draw(ctx, w, angle, contacts, now) {
    const cx = w / 2, cy = w / 2, R = w / 2 - 4;
    ctx.clearRect(0, 0, w, w);
    ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.clip();
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R); g.addColorStop(0, '#0B3627'); g.addColorStop(1, '#081510');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, w);
    ctx.strokeStyle = 'rgba(74,222,128,.38)'; ctx.lineWidth = 1;
    for (let i = 1; i <= 4; i++) { ctx.beginPath(); ctx.arc(cx, cy, R * i / 4, 0, TAU); ctx.stroke(); }
    for (let i = 0; i < 4; i++) { const a = i * Math.PI / 4; ctx.beginPath(); ctx.moveTo(cx - R * Math.cos(a), cy - R * Math.sin(a)); ctx.lineTo(cx + R * Math.cos(a), cy + R * Math.sin(a)); ctx.stroke(); }
    const wedge = 1.15, start = angle - wedge - Math.PI / 2;
    if (ctx.createConicGradient) {
      const cg = ctx.createConicGradient(start, cx, cy); cg.addColorStop(0, 'rgba(0,255,136,0)'); cg.addColorStop(wedge / TAU, 'rgba(0,255,136,.5)');
      ctx.fillStyle = cg; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R, start, angle - Math.PI / 2); ctx.closePath(); ctx.fill();
    }
    ctx.strokeStyle = '#00FF88'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx, cy);
    ctx.lineTo(cx + R * Math.sin(angle), cy - R * Math.cos(angle)); ctx.stroke();
    for (const c of contacts) {
      const lit = Math.max(0, 1 - (now - c.hit) / 1800), x = cx + c.r * R * Math.sin(c.a), y = cy - c.r * R * Math.cos(c.a);
      ctx.fillStyle = 'rgba(74,222,128,' + (0.14 + 0.3 * lit) + ')'; ctx.beginPath(); ctx.arc(x, y, w * 0.035, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(74,222,128,' + (0.45 + 0.55 * lit) + ')'; ctx.beginPath(); ctx.arc(x, y, w * 0.019, 0, TAU); ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = '#FFD700'; ctx.beginPath(); ctx.arc(cx, cy, w * 0.014, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#D4AF37'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.stroke();
  }
  // opts: speed() -> radians/sec, contacts() -> list. Returns {stop()}.
  function start(canvas, opts) {
    const ctx = canvas.getContext('2d'), w = canvas.width; let angle = 0, last = performance.now(), stopped = false, raf;
    const reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    function frame(t) {
      if (stopped) return;
      const dt = Math.min(0.1, (t - last) / 1000); last = t;
      const sp = (opts.speed ? opts.speed() : 0.9) * (reduced ? 0.4 : 1);
      angle = (angle + sp * dt) % TAU;
      const cs = opts.contacts();
      for (const c of cs) { const d = ((angle - c.a) % TAU + TAU) % TAU; if (d < sp * dt * 1.5 + 0.04) c.hit = t; }
      draw(ctx, w, angle, cs, t); raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    return { stop() { stopped = true; cancelAnimationFrame(raf); } };
  }
  // Plays the whole recording; rate ramps 1.0x -> maxRate over the recording. loop=true restarts until stop().
  function playSonar(url, o) {
    o = o || {}; const maxRate = o.maxRate || 2; let stopped = false;
    const au = new Audio(url); au.preservesPitch = true; au.playbackRate = 1;
    const rate = () => (au.duration > 0 ? 1 + (au.currentTime / au.duration) * (maxRate - 1) : 1);
    const iv = setInterval(() => { if (stopped) return; const r = rate(); try { au.playbackRate = r; } catch (e) {} o.onProgress && o.onProgress(au.duration > 0 ? au.currentTime / au.duration : 0, r); }, 100);
    const stop = () => { stopped = true; clearInterval(iv); try { au.pause(); } catch (e) {} };
    au.addEventListener('ended', () => { if (stopped) return; if (o.loop) { au.currentTime = 0; au.playbackRate = 1; au.play().catch((e) => o.onError && o.onError(e)); } else { stop(); o.onEnd && o.onEnd(); } });
    au.addEventListener('error', () => { if (!stopped) { stop(); o.onError && o.onError(new Error('audio error')); } });
    au.play().catch((e) => { if (!stopped) { stop(); o.onError && o.onError(e); } });
    return { stop, rate };
  }
  window.Radar = { start, playSonar, contactsFrom };
})();
