// Recording, turning a recording into a small MP3 that plays on every device, and playing sound.
(function () {
  'use strict';
  const MAX = 60;                                            // longest recording, in seconds
  let cur = null;                                            // the recording in progress
  let ctx = null;
  const AC = () => (ctx = ctx || new (window.AudioContext || window.webkitAudioContext)());

  function toMp3(pcm, rate) {
    const enc = new lamejs.Mp3Encoder(1, rate, 56), out = [], n = 1152;
    for (let i = 0; i < pcm.length; i += n) { const b = enc.encodeBuffer(pcm.subarray(i, i + n)); if (b.length) out.push(new Uint8Array(b)); }
    const e = enc.flush(); if (e.length) out.push(new Uint8Array(e));
    const len = out.reduce((s, x) => s + x.length, 0), all = new Uint8Array(len); let p = 0;
    for (const x of out) { all.set(x, p); p += x.length; }
    return all;
  }
  async function finish(blob) {
    const src = await AC().decodeAudioData(await blob.arrayBuffer()), rate = 24000;
    const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(src.duration * rate)), rate), node = off.createBufferSource();
    node.buffer = src; node.connect(off.destination); node.start();
    const f = (await off.startRendering()).getChannelData(0);
    let peak = 0; for (const x of f) { const a = Math.abs(x); if (a > peak) peak = a; }
    if (f.length < rate * 0.4) throw new Error('short');
    if (peak < 0.008) throw new Error('silent');
    const gain = Math.min(8, 0.9 / peak), pcm = new Int16Array(f.length);   // quiet phones are brought up to a normal level
    for (let i = 0; i < f.length; i++) pcm[i] = Math.max(-1, Math.min(1, f[i] * gain)) * 32767;
    const N = 48, step = f.length / N, pk = [];
    for (let i = 0; i < N; i++) { let m = 0; for (let j = Math.floor(i * step); j < (i + 1) * step && j < f.length; j++) m = Math.max(m, Math.abs(f[j])); pk.push(Math.round(m * gain * 100)); }
    return { mp3: toMp3(pcm, rate), pk, dur: Math.round(f.length / rate * 10) / 10 };
  }

  // an MP3 as plain samples at 16 kHz, and its outline: one character (0 to z) for every 0.025 s
  window.SAMPLES = async u8 => (await new OfflineAudioContext(1, 1, 16000).decodeAudioData(u8.slice().buffer)).getChannelData(0).slice();
  window.OUTLINE = (x, a, b) => { const p = []; for (let i = Math.round(a * 16000); i < Math.min(x.length, b * 16000); i += 400) { let m = 0; for (let j = i; j < i + 400 && j < x.length; j++) m = Math.max(m, Math.abs(x[j])); p.push(m); } const t = Math.max(...p, 1e-4); return p.map(v => Math.round(v / t * 35).toString(36)).join(''); };

  window.REC = {
    get busy() { return !!cur; },
    id: () => cur && cur.id,
    async start(id, onLevel, onDone, onFail) {
      if (cur) return;
      PLAY.stop();
      cur = { id }; const me = cur;
      try {
        if (!navigator.mediaDevices || !window.MediaRecorder) throw new Error('nomic');
        AC().resume();
        // the phone's own "clean up" filters are switched off: they can remove ghunnah and soft letters
        const st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
        if (cur !== me) { st.getTracks().forEach(t => t.stop()); return; }
        const mr = new MediaRecorder(st), parts = [], an = AC().createAnalyser(), src = AC().createMediaStreamSource(st);
        an.fftSize = 1024; src.connect(an); const buf = new Uint8Array(1024), t0 = performance.now();
        me.stop = drop => { if (me.over) return; me.over = true; me.drop = drop; clearInterval(me.tick); if (mr.state !== 'inactive') mr.stop(); };
        mr.ondataavailable = e => e.data.size && parts.push(e.data);
        mr.onstop = async () => {
          src.disconnect(); st.getTracks().forEach(t => t.stop()); clearInterval(me.tick);
          try { const r = me.drop ? null : await finish(new Blob(parts, { type: mr.mimeType })); cur = null; onDone(r); }
          catch (e) { cur = null; onFail(e); }
        };
        mr.start();
        me.tick = setInterval(() => {
          an.getByteTimeDomainData(buf); let m = 0; for (const x of buf) m = Math.max(m, Math.abs(x - 128));
          const s = (performance.now() - t0) / 1000; onLevel(Math.min(1, m / 70), s); if (s >= MAX) me.stop();
        }, 60);
      } catch (e) { if (cur === me) cur = null; onFail(e); }
    },
    stop(drop) { if (cur && cur.stop) cur.stop(drop); else if (cur && drop) cur = null; }
  };

  // one thing plays at a time; every button and waveform with the same data-play key shows it
  const au = new Audio(); let unlocked = false;
  const hush = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
  const packs = {};                                          // al-Husary's clips: one file per lesson, fetched when first needed
  window.AUDIO = {};
  window.HUSARY = async id => {
    const l = id.split('-')[0];
    packs[l] = packs[l] || new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'audio/lesson-' + l + '.js'; s.onload = ok; s.onerror = () => { delete packs[l]; no(new Error('network')); }; document.head.append(s); });
    await packs[l]; return Uint8Array.from(atob(AUDIO[l][id]), c => c.charCodeAt(0));
  };
  let part = null, key = null, url = null, raf = 0, want = 0;
  const paint = () => {
    const p = au.duration ? au.currentTime / au.duration : 0;
    if (window.FOLLOW) FOLLOW(key, au.currentTime);
    document.querySelectorAll('[data-play]').forEach(b => { const on = b.dataset.play === key; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    document.querySelectorAll('.wave').forEach(w => { const on = w.dataset.wave === key, n = w.children.length; for (let i = 0; i < n; i++) w.children[i].classList.toggle('done', on && i / n < p); });
    document.querySelectorAll('.cmp [data-row]').forEach(r => {              // the moving line on the comparison
      const on = key && (r.dataset.row === key || 'x:' + r.dataset.row === key), h = r.querySelector('.head'); h.hidden = !on; if (!on) return;
      const f = Math.max(0, Math.min(1, (au.currentTime - r.dataset.from) / r.dataset.span)); h.style.right = f * 100 + '%';
      const sc = r.closest('.scroller'); if (sc.scrollWidth > sc.clientWidth + 4) sc.scrollLeft = -Math.max(0, f * sc.scrollWidth - sc.clientWidth * 0.5);
    });
    if (part && key && !au.paused && au.currentTime >= part[1]) return PLAY.stop();
    raf = key ? requestAnimationFrame(paint) : 0;
  };
  au.onended = () => { if (au.src !== hush) PLAY.stop(); };
  window.PLAY = {
    async toggle(k, get, range) {
      if (key === k) return this.stop();
      this.stop(); key = k; part = range || null; const me = ++want; paint();
      if (!unlocked) { unlocked = true; au.src = hush; au.play().catch(() => 0); }   // iPhones only allow sound that starts with the tap itself
      try {
        const s = await get(); if (me !== want) return;
        if (s instanceof Uint8Array) { url = URL.createObjectURL(new Blob([s], { type: 'audio/mpeg' })); au.src = url; } else au.src = s;
        if (range) { await new Promise(ok => { if (au.readyState) ok(); else au.onloadedmetadata = ok; }); if (me !== want) return; au.currentTime = range[0]; }
        await au.play();
      } catch (e) { if (me === want) { this.stop(); throw e; } }
    },
    stop() { want++; au.pause(); key = null; if (url) { URL.revokeObjectURL(url); url = null; } cancelAnimationFrame(raf); paint(); }
  };
})();
