(function () {
  'use strict';
  const $ = s => document.querySelector(s), main = $('#main');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const L = LESSONS, byId = Object.fromEntries(L.map(l => [l.id, l])), num = Object.fromEntries(L.map((l, i) => [l.id, i + 1]));
  const exById = {}; L.forEach(l => l.e.forEach(e => { exById[e.id] = e; }));
  const name = l => l.t + (l.s ? ', ' + l.s : '');
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  const ago = d => { if (!d) return ''; const s = (Date.now() - d) / 1000; return s < 90 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' minutes ago' : s < 86400 ? plural(Math.round(s / 3600), 'hour') + ' ago' : s < 7 * 86400 ? plural(Math.round(s / 86400), 'day') + ' ago' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); };
  const I = {
    play: '<svg viewBox="0 0 24 24" class="i-play"><path d="M7 4.5v15l13-7.5z"/></svg><svg viewBox="0 0 24 24" class="i-stop"><path d="M6 6h12v12H6z"/></svg>',
    mic: '<svg viewBox="0 0 24 24"><path d="M12 15a3.5 3.5 0 0 0 3.5-3.5v-5a3.5 3.5 0 0 0-7 0v5A3.5 3.5 0 0 0 12 15zm6.5-3.5a6.5 6.5 0 0 1-5.5 6.4V21h-2v-3.1a6.5 6.5 0 0 1-5.5-6.4h2a4.5 4.5 0 0 0 9 0z"/></svg>'
  };

  // ---------- state ----------
  let site = null, user = null, role = null, me = null;       // role: 'teacher' | 'student' | null
  let conf = {};                                              // lesson id -> the teacher's changes to it
  let recs = {}, drafts = {}, offs = [];                      // student: own recordings; teacher: those waiting
  let students = [], marks = {}, slips = null, stuRecs = null, history = null;
  let classes = [], own = {}, view = 'all', picked = new Set(), teachers = null;   // own: this teacher's own responses; view: the class being looked at
  const isOwner = () => role === 'teacher' && site.owner === user.uid, isSuper = () => isOwner() || (role === 'teacher' && me.super === true);
  const className = cid => (classes.find(c => c.id === cid) || {}).name || (cid ? 'Class' : 'No class');
  const inView = cid => view === 'all' || (cid || '') === (view === 'none' ? '' : view);
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
  const arrange = x => x.sort((a, b) => !a.cid - !b.cid || className(a.cid).localeCompare(className(b.cid), undefined, { numeric: true }) || a.name.localeCompare(b.name) || a.username.localeCompare(b.username));
  const live = (...a) => { offs.push(DB.watch(...a)); };

  // ---------- lessons with the teacher's changes ----------
  const required = id => (conf[id] && conf[id].rec && conf[id].rec.length ? conf[id].rec : byId[id].rec);
  const open = id => !(conf[id] && conf[id].closed);
  const replies = (id, kind) => (own[id] && own[id][kind]) || shared(id, kind);
  const shared = (id, kind) => (conf[id] && conf[id][kind]) || (kind === 'pass' ? RESPONSES[id].pass.concat(RESPONSES.pass) : RESPONSES[id].fail.concat(RESPONSES.any));
  function tally(id, R, D) {                                  // how one student stands in one lesson
    const t = { need: 0, passed: 0, waiting: 0, again: 0, ready: 0, left: 0 };
    for (const x of required(id)) { t.need++; const r = R[x], d = D && D[x]; if (r && r.status === 'passed') t.passed++; else if (d) t.ready++; else if (r && r.status === 'waiting') t.waiting++; else if (r) t.again++; else t.left++; }
    t.done = t.passed === t.need;
    return t;
  }
  const cls = cid => classes.find(c => c.id === cid);
  const released = cid => ((cls(cid) || {}).lessons || []).filter(id => byId[id] && open(id));   // the lessons this class has been given
  const mine = id => released(me.cid).includes(id);            // for a student: can I see this lesson?

  // ---------- deadlines, submissions and scores ----------
  let boards = {};                                            // 'class_lesson' -> the class totals
  const board1 = (cid, lid) => boards[cid + '_' + lid] || {};
  const dueOf = (cid, lid) => ((cls(cid) || {}).due || {})[lid] || '';                 // 'YYYY-MM-DD'; the deadline is the end of that day
  const dueEnd = d => new Date(d + 'T23:59:59');
  const dueText = d => { const n = Math.ceil((dueEnd(d) - Date.now()) / 864e5), day = dueEnd(d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }); return n < 1 ? `Deadline passed (${day})` : n === 1 ? 'Due today' : n === 2 ? 'Due tomorrow' : `Due ${day}`; };
  const isLate = (cid, lid, at) => { const d = dueOf(cid, lid); return !!d && (at || Date.now()) > dueEnd(d); };
  // A recording passed first time scores 100, second time 80, third 60, after that 50; one still to be redone scores 0.
  function score(lid, R) {
    const x = required(lid).map(e => R[e]); if (x.some(r => !r || r.status === 'waiting')) return null;   // only once everything set has been marked
    return Math.round(x.reduce((s, r) => s + (r.status === 'passed' ? [100, 80, 60][r.n - 1] || 50 : 0), 0) / x.length);
  }
  const share = (cid, lid) => { const n = (cls(cid) || {}).size || 0, k = Object.keys(board1(cid, lid).sent || {}).length; return n ? Math.min(100, Math.round(k / n * 100)) : 0; };
  async function tot(cid, lid) {                              // works out a class's totals again from its recordings
    if (!cid) return;
    const by = {}, old = board1(cid, lid).sent || {}, sent = {}, marks = [];
    for (const r of await DB.list('recs', { cid, lid })) (by[r.sid] = by[r.sid] || {})[r.ex] = r;
    for (const sid in by) { const x = required(lid).map(e => by[sid][e]); if (x.every(Boolean)) sent[sid] = old[sid] || new Date(Math.max(...x.map(r => +r.at))); const v = score(lid, by[sid]); if (v !== null) marks.push(v); }
    await DB.commit([{ set: `boards/${cid}_${lid}`, data: { cid, lid, sent, marked: marks.length, avg: marks.length ? Math.round(marks.reduce((a, b) => a + b, 0) / marks.length) : 0 } }]);
  }
  const classLine = lid => { const b = board1(me.cid, lid); return `${share(me.cid, lid)}% of your class have submitted${(b.marked || 0) >= 3 ? `, class average ${b.avg}%` : ''}`; };

  // ---------- small pieces ----------
  // Each word is one shape from the 15-line mushaf, with the coloured letters laid exactly over it.
  const GROUPS = [...new Set(L.map(l => l.g))], hue = r => r ? 'c' + (GROUPS.indexOf(byId[r].g) + 1) : 'c0';
  const word = (e, i, plain) => { const [w, ...parts] = e.g[i]; return `<span class="w" style="font-family:M${e.id.split('-')[0]}">${w}${plain ? '' : parts.map(([p, r]) => `<i class="${hue(r)}" data-r="${r}">${p}</i>`).join('')}</span>`; };
  // Colouring of earlier rules. The teacher sets how a lesson starts for the class; a student can switch it for themselves,
  // until the teacher changes the class setting again. A teacher's own switch affects only what that teacher sees.
  const saved = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem(k)); localStorage.setItem(k, JSON.stringify(v)); } catch (e) { return (saved.m = saved.m || {})[k] = v === undefined ? (saved.m || {})[k] : v; } };
  const classEarlier = (cid, lid) => !((cls(cid) || {}).plain || {})[lid];
  const earlierKey = lid => 'earlier:' + me.id + (role === 'student' ? ':' + lid : '');
  function earlierOn(lid) { const p = saved(earlierKey(lid)); if (role !== 'student') return p !== false; const base = classEarlier(me.cid, lid); return p && p.base === base ? p.v : base; }
  const earlierSwitch = lid => byId[lid].e.some(e => e.p) ? `<label class="switch earlier-sw"><input type="checkbox" data-act="earlier" data-l="${lid}"${earlierOn(lid) ? ' checked' : ''}><span>Colour the rules from earlier lessons</span></label>` : '';
  function verse(e, big, key) {                               // key: also list the earlier rules found in it
    const on = role && earlierOn(e.id.split('-')[0]);
    return `<p class="verse${big ? ' big' : ''}${on ? '' : ' plain'}" lang="ar" dir="rtl" role="img" aria-label="${esc(e.w.join(' '))}" data-v="${e.id}">${e.g.map((_, i) => word(e, i)).join(' ')}</p>${key && e.p && on ? `<p class="earlier"><span>Rules you’ve met before</span>${e.p.map(r => `<button class="${hue(r)}" data-show="${r}" data-in="${e.id}">${name(byId[r])}</button>`).join('')}</p>` : ''}`;
  }
  // while something plays, the word being recited is lit in the verse and under the waves
  window.FOLLOW = (key, t) => {
    let id = '', at = -1;
    if (key) { const k = key.replace(/^x:/, ''), h = k[0] === 'h', W = h ? (TIMINGS[k.slice(2)] || {}).w : cmp[k] && cmp[k].w; id = h || k[0] === 'd' ? k.slice(2) : k.slice(2).split('_').pop(); if (W) { const u = h ? t : t - cmp[k].from; W.forEach(([a], i) => { if (u >= a - 0.04) at = i; }); } }
    document.querySelectorAll('.verse[data-v]').forEach(v => { const on = v.dataset.v === id; if (on || v.dataset.lit) { v.dataset.lit = on && at >= 0 ? 1 : ''; v.querySelectorAll('.w').forEach((w, i) => w.classList.toggle('now', on && i === at)); } });
  };
  const wave = (k, pk) => `<span class="wave" data-wave="${k}" aria-hidden="true">${(pk || []).map(v => `<i style="height:${Math.max(8, Math.min(100, v | 0))}%"></i>`).join('')}</span>`;
  // ---------- al-Husary's wave and the student's, on one time scale ----------
  // Time runs right to left, so the words under the waves read in the same order as the verse.
  const cmp = {};                                             // 'd:1-01' or 'r:...' -> the lined-up result
  const LENGTH = { 1: 'ghunnah', 3: 'ghunnah', 4: 'ghunnah', 5: 'ghunnah', 6: 'ghunnah', 7: 'ghunnah' };
  const sec = v => v.toFixed(1) + 's';
  function outline(e, len, T) {                               // a filled wave, mirrored about the middle
    const st = 0.025 / T * 1000, v = [...e].map(c => Math.max(0.8, parseInt(c, 36) / 35 * 23)), up = v.map((y, i) => `${(1000 - i * st).toFixed(1)} ${(24 - y).toFixed(1)}`), dn = v.map((y, i) => `${(1000 - i * st).toFixed(1)} ${(24 + y).toFixed(1)}`).reverse();
    return `<svg viewBox="0 0 1000 48" preserveAspectRatio="none" aria-hidden="true"><path d="M${up.concat(dn).join('L')}Z"/></svg>`;
  }
  function row(kind, key, words, t, from, T) {                // t: {e, d, m, w} with times counted from where the voice begins
    const pc = v => (v / T * 100).toFixed(2) + '%';
    return `<div class="wrow ${kind}" data-row="${key}" data-from="${from}" data-span="${T}"><div class="track">${(t.m || []).map(([a, b]) => `<button class="held" style="right:${pc(a)};width:${pc(b - a)}" data-part="${key}" data-a="${(a + from).toFixed(2)}" data-b="${(b + from).toFixed(2)}" title="Hear just this sound" aria-label="Hear just this sound, ${sec(b - a)}"><b>${sec(b - a)}</b></button>`).join('')}${outline(t.e, t.d, T)}<i class="head" hidden></i></div>
      <div class="words" lang="ar" dir="rtl">${(t.w || []).map(([a, b], i) => `<span style="right:${pc(a)};width:${pc(b - a)}">${word(words, i, true)}</span>`).join('')}</div></div>`;
  }
  function board(e, key) {                                    // key: the recording to put under al-Husary's, if there is one
    const h = TIMINGS[e.id]; if (!h) return '';
    const c = key && cmp[key], mine = c && c !== 'busy' ? c : null, T = Math.max(h.d, mine ? mine.d : 0, 1) * 1.02, ticks = [];
    for (let s = 0; s <= T; s++) ticks.push(`<i style="right:${s / T * 100}%">${s}</i>`);
    const who = role === 'student' ? 'You' : 'Student';
    return `<div class="cmp" data-cmp="${e.id}"><div class="names" aria-hidden="true"><span>Al-Husary</span>${mine ? `<span>${who}</span>` : ''}</div><div class="scroller" dir="rtl" tabindex="0" aria-label="Sound waves, in seconds"><div class="lanes" style="min-width:${Math.round(T * 62)}px">${row('his', 'h:' + e.id, e, h, 0, T)}<div class="yours">${mine ? row('mine', key, e, mine, mine.from, T) : ''}</div><div class="ticks">${ticks.join('')}</div></div></div>${mine ? advice(e, h, mine) : c === 'busy' ? '<p class="hint">Lining up the two waves…</p>' : h.m.length ? `<p class="hint">The shaded part is ${h.m.length > 1 ? 'where the rule is held. Match those lengths.' : `the ${LENGTH[e.id.split('-')[0]] || 'Madd'}: ${sec(h.m[0][1] - h.m[0][0])}. Match that length.`}</p>` : ''}</div>`;
  }
  function advice(e, h, m) {
    const id = e.id.split('-')[0], what = LENGTH[id] || 'Madd', you = role === 'student', free = id === '15' || id === '11';
    const whole = `<p class="hint">Whole phrase: ${you ? 'you' : 'student'} ${sec(m.d)}, al-Husary ${sec(h.d)}.</p>`;
    if (m.lost) return whole + '<p class="hint">These two couldn’t be lined up sound by sound. Check the words, or listen to both and compare by ear.</p>';
    if (!h.m.length) return whole;
    const held = x => x.reduce((s, [a, b]) => s + b - a, 0), pace = Math.max(0.45, Math.min(1.5, (m.d - held(m.m) + 0.8) / (h.d - held(h.m) + 0.8)));   // a student may rightly read faster or slower than al-Husary
    return `<ul class="lens">${h.m.map(([a, b], i) => {
      const his = b - a, mine = m.m[i][1] - m.m[i][0], aim = his * pace, r = mine / aim, k = Math.max(0, h.w.findIndex(([x, y]) => (a + b) / 2 < y + 0.01));
      const v = r < (free ? 0.4 : 0.68) ? ['again', 'Too short'] : r > (free ? 1.9 : 1.5) ? ['again', 'Too long'] : ['pass', 'Good length'];
      return `<li><span class="ar" lang="ar" dir="rtl">${word(e, k, true)}</span><span class="st ${v[0]}">${v[1]}</span><span>${you ? 'Yours' : 'Student’s'} ${sec(mine)}${v[0] === 'again' ? `, aim for about ${sec(aim)}${Math.abs(aim - his) > 0.15 ? ` at ${you ? 'your' : 'this'} speed` : ''}` : ''} (al-Husary ${sec(his)})</span></li>`;
    }).join('')}</ul>${whole}<p class="hint">${free ? `When stopping, 2, 4 or 6 counts are all allowed. ` : ''}Tap a shaded part to hear just the ${what}. ${m.unsure ? 'This one was harder to line up, so treat the lengths with care:' : 'Lengths are measured automatically and can be slightly out:'} ${you ? 'your teacher’s ear decides' : 'your ear decides'}.</p>`;
  }
  async function lineUp(e, key, get) {
    if (!TIMINGS[e.id] || cmp[key]) return;
    cmp[key] = 'busy'; showBoard(e, key);
    try {
      const h = TIMINGS[e.id], [H, S] = await Promise.all([HUSARY(e.id).then(SAMPLES), get().then(SAMPLES)]);
      await new Promise(ok => setTimeout(ok, 30));
      const r = COMPARE.line(H, S, h.m.concat(h.w));
      const f = r.voice[0], d = r.voice[1] - f, t = r.spans.map(([a, b]) => [Math.max(0, a - f), Math.min(d, b - f)]), lost = r.cost > 4.25;   // lost: too different to measure, so show the waves alone
      cmp[key] = { from: f, d, e: OUTLINE(S, f, r.voice[1]), m: lost ? [] : t.slice(0, h.m.length), w: lost ? [] : t.slice(h.m.length), lost, unsure: r.cost > 4 };
    } catch (x) { console.warn(x); delete cmp[key]; showBoard(e, key); throw x; }
    showBoard(e, key);
  }
  function showBoard(e, key) {                                // redraw one comparison without touching the rest of the page
    if (REC.busy) return;
    document.querySelectorAll(`[data-slot="${key}"]`).forEach(s => { s.innerHTML = slotHTML(e, key); });
  }
  const slotHTML = (e, key) => board(e, key) + (cmp[key] || !TIMINGS[e.id] ? '' : `<button class="btn soft" data-line="${key}" data-e="${e.id}">Compare ${role === 'student' ? 'mine' : ''} with al-Husary</button>`);
  const slot = (e, key) => `<div data-slot="${key}">${slotHTML(e, key)}</div>`;
  const recording = async key => { const x = key.slice(2); if (key[0] === 'd') return drafts[x].mp3; const a = await DB.get('audio/' + (role === 'student' ? me.id + '_' + x : x)); if (!a) throw new Error('gone'); return a.mp3; };

  const husary = (e, label, first) => e.na ? '' : `<button class="btn ${first ? 'main' : 'soft'}" data-play="h:${e.id}">${I.play}<span>${label || 'Al-Husary'}</span></button>`;
  const surahAyah = e => `Qur’an ${e.r}`;
  const stopNote = e => e.s ? `<p class="hint">Stop on the last word.${e.s === 2 && !e.na ? ' Al-Husary carries on reading here, so listen for the words and then stop yourself.' : ''}</p>` : '';
  const about = x => L.find(l => x.startsWith(name(l) + ': '));     // is this comment about a particular (earlier) rule?
  const comment = x => { const l = about(x); return l ? `<b class="${hue(l.id)}">${name(l)}:</b> ${esc(x.slice(name(l).length + 2))}` : esc(x); };
  const chips = list => list && list.length ? `<ul class="fb">${list.map(x => `<li>${comment(x)}</li>`).join('')}</ul>` : '';
  let tt; function toast(m) { const t = $('#toast'); t.textContent = m; t.className = 'show'; clearTimeout(tt); tt = setTimeout(() => { t.className = ''; }, 4200); }
  function ask(html, yes, danger) {                           // resolves to the form's fields, or null
    const d = $('#ask');
    d.innerHTML = `<form method="dialog">${html}<div class="row end"><button value="" class="btn soft" formnovalidate>Cancel</button><button value="ok" class="btn ${danger ? 'danger' : 'main'}">${yes}</button></div></form>`;
    d.returnValue = ''; d.showModal();
    return new Promise(ok => { d.onclose = () => ok(d.returnValue === 'ok' ? Object.fromEntries(new FormData(d.querySelector('form'))) : null); });
  }
  const why = e => {
    const c = String(e && (e.code || e.message) || e);
    if (/permission-denied/.test(c)) return 'The database refused that. Check that the latest firestore.rules are published in Firebase.';
    if (/invalid-credential|wrong-password|user-not-found|invalid-email/.test(c)) return 'That username or password isn’t right.';
    if (/too-many-requests/.test(c)) return 'Too many tries. Wait a few minutes, then try again.';
    if (/email-already/.test(c)) return 'That email already has a login.';
    if (/weak-password/.test(c)) return 'Choose a password with at least 6 characters.';
    if (/operation-not-allowed|configuration-not-found/.test(c)) return 'Email/Password sign-in isn’t switched on yet in Firebase (Authentication, Sign-in method).';
    if (/network|unavailable|offline/.test(c)) return 'No internet connection. Nothing was lost; try again when you are back online.';
    if (/resource-exhausted/.test(c)) return 'The free daily limit has been reached. It resets overnight.';
    return 'That didn’t work (' + c + ').';
  };
  const busy = async (btn, f) => { if (btn) btn.disabled = true; try { return await f(); } catch (e) { console.error(e); toast(why(e)); } finally { if (btn) btn.disabled = false; } };

  // ---------- routes ----------
  const route = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const go = h => { if (location.hash === h) draw(); else location.hash = h; };
  let here = location.hash, came = '';
  const homeFirst = () => { if (location.hash === '#/review') { window.history.replaceState(null, '', '#/'); here = '#/'; } };   // opening the site or signing in starts at Home; refreshing Review stays there
  if (((performance.getEntriesByType('navigation')[0] || {}).type || 'navigate') !== 'reload') homeFirst();
  addEventListener('hashchange', () => { came = here; here = location.hash; if (route()[0] !== 'class') untrack(); REC.stop(true); PLAY.stop(); history = null; draw(); scrollTo(0, 0); });
  let last = '', loaded = false;
  function draw(soft) {                                       // soft: new data arrived, so don't disturb someone recording or typing
    if (soft && (pressing || REC.busy || $('#ask').open || (main.contains(document.activeElement) && document.activeElement.matches('textarea, input:not([type=checkbox]):not([type=file])')))) { header(); return; }
    header();
    const r = route();
    let h;
    if (!user || !role) h = welcome();
    else if (!loaded) h = '<p class="quiet pad">Loading…</p>';
    else if (role === 'student') h = r[0] === 'lesson' && byId[r[1]] ? lessonPage(r[1]) : studentHome();
    else if (r[0] === 'students') h = r[1] ? studentPage(r[1]) : studentsPage();
    else if (r[0] === 'class') h = trackPage(r[1], r[2]);
    else if (r[0] === 'lessons') h = byId[r[1]] ? lessonEdit(r[1]) : lessonsPage();
    else if ((r[0] === 'admin' || r[0] === 'settings') && isSuper()) h = adminPage();
    else if (r[0] === 'review') h = reviewPage(r[1], r[2]);
    else h = teacherHome();
    main.className = role || 'out';
    if (h !== last || !soft) {
      const typed = soft ? [...main.querySelectorAll('form[data-form] [name], textarea[name]')].filter(x => x.type !== 'hidden' && (x.tagName === 'SELECT' ? x.selectedIndex > 0 : x.type === 'checkbox' ? x.checked !== x.defaultChecked : x.value !== x.defaultValue)).map(x => [x.closest('form') && x.closest('form').dataset.form, x.name, x.type === 'checkbox' ? x.checked : x.value]) : [];
      main.innerHTML = h; last = h; pageHead();
      for (const [f, n, v] of typed) { const x = main.querySelector(`form[data-form="${f}"] [name="${n}"]`); if (x) { if (x.type === 'checkbox') x.checked = v; else if (x.tagName !== 'SELECT' || [...x.options].some(o => o.value === v)) x.value = v; } }   // an update must never wipe what someone is typing
    }
  }
  function pageHead() {                                       // the page's title, and what belongs with it, sit on the coloured band
    if (!role || main.querySelector('.phead,.band')) return;
    const top = [...main.children].filter((x, i) => !(i === 0 && x.matches('.slips'))), n = top.findIndex(x => !x.matches('.back,h1,.lead,.arh,.picker')), mv = n < 0 ? top : top.slice(0, n);
    if (!mv.some(x => x.matches('h1'))) return;
    const d = document.createElement('div'); d.className = 'phead'; d.append(...mv); main.prepend(d);
  }
  let pressing = false;                                       // a redraw waits until a press or some typing is finished
  const later = () => setTimeout(() => { pressing = false; if (user && role) draw(true); }, 120);
  addEventListener('pointerdown', () => { pressing = true; }); addEventListener('pointerup', later); addEventListener('pointercancel', later);
  main.addEventListener('focusout', later);
  function header() {
    const t = $('#top'); document.title = (site && site.name) || 'Lantern Academy Tajweed';
    if (!role) { t.innerHTML = ''; t.hidden = true; return; }
    t.hidden = false;
    const r = route()[0] || 'home', n = Object.keys(recs).length;
    const tab = (k, l) => `<a href="#/${k}"${r === k || (r === 'class' && k === 'students') ? ' aria-current="page"' : ''}>${l}</a>`;
    t.innerHTML = `<div class="bar"><a class="brand" href="#/"><img src="img/emblem.png" alt="" width="93" height="160">${esc(site.name)}</a>${role === 'teacher' ? `<nav><a href="#/"${r === 'home' ? ' aria-current="page"' : ''}>Home</a>${tab('review', 'Review' + (n ? ` <b class="count">${n}</b>` : ''))}${tab('students', isSuper() ? 'Classes' : (me.classes || []).length > 1 ? 'My classes' : 'My class')}${tab('lessons', 'Lessons')}${isSuper() ? tab('admin', 'Super admin') : ''}</nav>` : ''}<span class="who">${esc(me.name)}</span><button class="link" data-act="out">Sign out</button></div>${DB.demo ? `<p class="demo">Demo, saved only in this browser. View as: ${[['demo-student', 'student'], ['demo-teacher2', 'class teacher'], ['demo-teacher', 'owner']].map(([u, n]) => u === user.uid ? `<b>${n}</b>` : `<button class="link" data-act="swap" data-u="${u}">${n}</button>`).join(' · ')}</p>` : ''}`;
  }

  const LOGO = '<img class="logo" src="img/logo.png" alt="Lantern Academy" width="461" height="640">';
  const ayah = () => `<figure class="ayah">${LOGO}<div role="img" lang="ar" dir="rtl" aria-label="${BANNER.text}">${BANNER.svg}</div><figcaption>${BANNER.meaning} <span>${BANNER.ref}</span></figcaption></figure>`;

  // ---------- signing in ----------
  let gate = 'load', gateMsg = '';
  function welcome() {
    if (gate === 'load') return '<p class="quiet pad">Loading…</p>';
    const hero = `<div class="hero">${ayah()}<h1>${esc(site ? site.name : 'Lantern Academy Tajweed')}</h1>`;
    if (gate === 'demo') return hero + `<p>Learn a rule, recite the examples, and send your best recordings to your teacher.</p></div>
      <div class="panel"><h2>Try it out</h2><p>This copy isn’t connected to Firebase yet, so it runs as a demo in this browser only.</p><div class="row"><button class="btn main" data-act="demoStudent">Enter as a student</button><button class="btn soft" data-act="demoTeacher">Enter as a class teacher</button><button class="btn soft" data-act="demoOwner">Enter as the owner</button></div></div>`;
    if (gate === 'setup') return hero + `<p>First-time setup. This happens once: whoever fills this in becomes the site’s owner.</p></div>
      <form class="panel" data-form="setup"><h2>Set up the site</h2><label>Name of the site<input name="site" required maxlength="60" value="Lantern Academy Tajweed"></label><label>Your name, as students will see it<input name="name" required maxlength="60" autocomplete="name"></label><label>Your email<input name="email" type="email" required autocomplete="username"></label><label>Choose a password<input name="pw" type="password" required minlength="8" autocomplete="new-password"></label><p class="err">${esc(gateMsg)}</p><button class="btn main">Create my teacher account</button></form>`;
    if (gate === 'error') return hero + `</div><div class="panel"><h2>The site can’t reach its database</h2><p>${esc(gateMsg)}</p><button class="btn main" data-act="reload">Try again</button></div>`;
    if (gate === 'noaccess') return hero + `</div><div class="panel"><h2>This login is switched off</h2><p>Students: ask your teacher to turn it back on or give you a new password. Teachers: ask a super admin.</p><button class="btn main" data-act="out">Sign out</button></div>`;
    return hero + `<p>Learn a rule, recite the examples, and send your best recordings to your teacher.</p></div>
      <form class="panel" data-form="login"><h2>Sign in</h2><label>Username<input name="id" required autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="username"></label><label>Password<input name="pw" type="password" required autocomplete="current-password"></label><p class="err">${esc(gateMsg)}</p><button class="btn main">Sign in</button><p class="hint">Students get their username and password from their teacher. Teachers sign in with their email. <button type="button" class="link" data-act="forgot">Teacher: I forgot my password</button></p></form>`;
  }
  let settingUp = false;
  let turn = 0;
  async function begin(u) {
    const my = ++turn, stale = () => my !== turn;             // if something changes again while this is loading, only the latest counts
    $('#toast').className = '';
    offs.forEach(f => f()); offs = []; untrack(); recs = {}; drafts = {}; conf = {}; students = []; marks = {}; classes = []; boards = {}; own = {}; view = 'all'; picked.clear(); teachers = null; slips = null; stuRecs = null; Object.keys(cmp).forEach(k => delete cmp[k]); role = null; me = null; loaded = false; user = u; REC.stop(true); PLAY.stop();
    if (settingUp) return;
    try { site = await DB.get('config/site'); if (stale()) return; } catch (e) { if (stale()) return; gate = 'error'; gateMsg = why(e); return draw(); }
    if (DB.demo && !site) { await seed(); site = await DB.get('config/site'); }
    if (DB.demo && !await DB.get('teachers/demo-teacher2')) await seedClass();
    if (!site) { gate = 'setup'; return draw(); }
    if (!u) { gate = DB.demo ? 'demo' : 'login'; return draw(); }
    try {
      const t = await DB.get('teachers/' + u.uid); if (stale()) return;
      if (t) { me = t; role = 'teacher'; } else { const a = await DB.get('accounts/' + u.uid), s = a && await DB.get('students/' + a.sid); if (s && s.active) { me = s; role = 'student'; } }
      if (stale()) return;
      if (!role) { gate = 'noaccess'; return draw(); }
      (await DB.list('lessons')).forEach(x => { conf[x.id] = x; });
      if (role === 'teacher') { const o = await DB.get('replies/' + u.uid); own = (o && o.lessons) || {}; }
      if (stale()) return;
    } catch (e) { if (stale()) return; gate = /permission/.test(String(e.code)) ? 'noaccess' : 'error'; gateMsg = why(e); return draw(); }
    const oops = e => toast(why(e));
    if (role === 'student') {
      drafts = await LOCAL.all('drafts', me.id + ':').catch(() => ({})); if (stale()) return;
      const cid = me.cid || ''; let a = 0, b = !cid;
      const both = () => { loaded = a && b; draw(true); };
      live('recs', 'sid', me.id, x => { recs = Object.fromEntries(x.map(r => [r.ex, r])); a = 1; both(); }, oops);
      if (cid) offs.push(DB.watchDoc('classes/' + cid, x => { classes = x ? [x] : []; b = 1; both(); }, () => { classes = []; b = 1; both(); }));
      if (cid) live('boards', { cid }, null, x => { boards = Object.fromEntries(x.map(r => [r.id, r])); draw(true); }, () => 0);
      offs.push(DB.watchDoc('students/' + me.id, x => { if (!x || !x.active || x.uid !== u.uid || (x.cid || '') !== cid) begin(user); else if (me && me.id === x.id) me = x; }, () => begin(user)));
    } else {
      const key = x => JSON.stringify([!!x.super, [...(x.classes || [])].sort()]), was = key(me);
      offs.push(DB.watchDoc('teachers/' + u.uid, x => { if (!x || key(x) !== was) begin(user); }, () => begin(user)));   // a change of class or role takes effect at once
      const parts = isSuper() ? [null] : (me.classes || []), R = {}, S = {}, seen = new Set();
      const got = k => { seen.add(k); loaded = seen.size >= (isSuper() ? 3 : parts.length * 3); draw(true); if (k[0] === 'c') heal(); };
      if (isSuper()) live('classes', null, null, x => { classes = x.filter(c => c.name).sort(byName); arrange(students); got('c'); }, oops);
      else for (const c of parts) offs.push(DB.watchDoc('classes/' + c, x => { classes = classes.filter(o => o.id !== c).concat(x && x.name ? [x] : []).sort(byName); got('c' + c); }, () => got('c' + c)));
      const heal = () => { if (loaded) for (const c of classes) { const n = students.filter(x => x.cid === c.id).length; if (c.size !== n) { c.size = n; DB.commit([{ up: 'classes/' + c.id, data: { size: n } }]).catch(() => 0); } } };   // keeps the class size right for the percentages
      const B = {};
      for (const c of parts) {
        live('boards', c && { cid: c }, null, x => { B[c] = x; boards = Object.fromEntries(Object.values(B).flat().map(r => [r.id, r])); draw(true); }, oops);
        // an ordinary teacher asks only for their own classes; the database refuses anything else
        live('recs', c ? { status: 'waiting', cid: c } : { status: 'waiting' }, null, x => { x.forEach(r => { const o = recs[r.id]; if (!o || +o.at !== +r.at) delete cmp['r:' + r.id]; }); R[c] = x; recs = Object.fromEntries(Object.values(R).flat().map(r => [r.id, r])); got('r' + c); }, oops);
        live('students', c && { cid: c }, null, x => { S[c] = x.filter(r => r.name); students = arrange(Object.values(S).flat()); got('s' + c); heal(); }, oops);
      }
      if (!parts.length) loaded = true;
    }
    draw();
  }

  // ---------- student ----------
  function status(id) {
    const t = tally(id, recs, drafts);
    if (t.done) return ['pass', 'Passed'];
    if (t.again) return ['again', plural(t.again, 'recording') + ' to do again'];
    if (t.ready) return ['ready', t.ready + ' ready to send'];
    if (t.waiting) return ['wait', t.left ? `${t.waiting} with your teacher, ${t.left} to record` : 'With your teacher'];
    return ['', t.passed ? `${t.left} left to record` : 'Not started'];
  }
  function studentHome() {
    const ls = L.filter(l => mine(l.id)), done = ls.filter(l => tally(l.id, recs).done).length;
    const rank = { again: 0, ready: 1, '': 2 }, next = ls.filter(l => status(l.id)[0] in rank).sort((a, b) => rank[status(a.id)[0]] - rank[status(b.id)[0]] || (dueOf(me.cid, a.id) || '9').localeCompare(dueOf(me.cid, b.id) || '9'))[0];
    let g = '', out = '';
    for (const l of ls) {
      const [c, s] = status(l.id);
      if (l.g !== g) { out += (g ? '</ol>' : '') + `<h2>${l.g}</h2><ol class="lessons">`; g = l.g; }
      const inner = `<span class="n">${num[l.id]}</span><span class="t">${l.t}${l.s ? `<small>${l.s}</small>` : ''}</span><span class="ar" lang="ar" dir="rtl">${l.ar}</span><span class="st ${c}">${s}</span><span class="cls">${dueOf(me.cid, l.id) && c !== 'pass' ? `<b${isLate(me.cid, l.id) ? ' class="late"' : ''}>${dueText(dueOf(me.cid, l.id))}</b> ` : ''}${classLine(l.id)}</span>`;
      out += `<li><a class="lesson" href="#/lesson/${l.id}">${inner}</a></li>`;
    }
    return `<div class="band">${ayah()}</div><section class="next">${next ? `<p>${status(next.id)[0] === 'again' ? 'Your teacher has sent feedback on' : 'Your next lesson is'}</p><h1>${name(next)}</h1>${verse(exById[required(next.id)[0]], true)}<a class="btn main" href="#/lesson/${next.id}">${status(next.id)[0] === 'again' ? 'See the feedback' : 'Open the lesson'}</a>`
      : !ls.length ? '<h1>No lessons yet</h1><p>Lessons appear here as soon as your teacher releases them.</p>' : done === ls.length ? '<h1>You have passed every lesson so far, al-ḥamdu lillāh.</h1><p>Your teacher will release the next one.</p>' : '<h1>Everything is with your teacher.</h1><p>Your results will appear here.</p>'}
      ${ls.length ? `<div class="prog" role="img" aria-label="${done} of ${ls.length} lessons passed"><i style="width:${done / ls.length * 100}%"></i></div><p class="hint">${done} of ${plural(ls.length, 'lesson')} passed</p>` : ''}</section>${out}${ls.length ? '</ol>' : ''}`;
  }
  function lessonPage(id) {
    const l = byId[id];
    if (!mine(id)) return '<p class="pad"><a href="#/">Back to lessons</a></p><p class="pad">Your teacher hasn’t released this lesson to your class.</p>';
    const need = required(id), t = tally(id, recs, drafts), rest = l.e.filter(e => !need.includes(e.id));
    const card = x => {
      const e = exById[x], r = recs[x], d = drafts[x], st = r && r.status === 'passed' ? 'passed' : d ? 'ready' : r ? r.status : '';
      const say = { passed: ['pass', 'Passed'], ready: ['ready', 'Ready to send'], waiting: ['wait', 'With your teacher'], again: ['again', 'Record again'], '': ['', 'Not recorded'] }[st];
      return `<li class="card" id="c-${x}"><div class="meta"><span>${surahAyah(e)}</span><span class="st ${say[0]}">${say[1]}</span></div>${verse(e, true, true)}${stopNote(e)}
        ${d || r ? slot(e, (d ? 'd:' : 'r:') + x) : board(e)}
        ${r && r.fb && r.fb.length ? `<div class="teacher ${r.status}"><b>Your teacher says</b>${chips(r.fb)}</div>` : ''}
        ${d || r ? `<div class="take"><button class="btn icon" data-play="${d ? 'd' : 'r'}:${x}" aria-label="Play my recording">${I.play}</button>${wave((d ? 'd:' : 'r:') + x, (d || r).pk)}<span class="hint">${(d || r).dur}s</span></div>` : ''}
        <div class="row">${husary(e, 'Listen to al-Husary', !d && !r)}${st === 'passed' ? '' : `<button class="btn ${st === '' || st === 'again' ? 'rec' : 'soft'}" data-rec="${x}">${I.mic}<span>${st === '' ? 'Record' : 'Record again'}</span></button>`}</div></li>`;
    };
    return `<div class="phead"><p class="back"><a href="#/">All lessons</a></p><h1>${name(l)}</h1><p class="arh" lang="ar" dir="rtl">${l.ar}</p></div><article class="rule">${l.x.map(p => `<p>${p}</p>`).join('')}</article>
      <div class="stats">${dueOf(me.cid, id) ? `<div${isLate(me.cid, id) && !t.done ? ' class="late"' : ''}><b>${dueText(dueOf(me.cid, id))}</b><span>${isLate(me.cid, id) ? 'You can still send it, marked as late' : 'Deadline'}</span></div>` : ''}<div><b>${share(me.cid, id)}%</b><span>of your class have submitted</span></div><div><b>${(board1(me.cid, id).marked || 0) >= 3 ? board1(me.cid, id).avg + '%' : '–'}</b><span>${(board1(me.cid, id).marked || 0) >= 3 ? 'class average score' : 'class average, shown once 3 students are marked'}</span></div>${score(id, recs) !== null ? `<div><b>${score(id, recs)}%</b><span>your score</span></div>` : ''}</div>
      <p class="hint">Score: 100% for a recording passed first time, 80% the second time, 60% the third, then 50%.</p>
      <h2>Recite and record</h2><p class="lead">Listen to al-Husary and follow each word as it lights up. Then record yourself and match his wave, as many times as you like. When you’re happy, press Send. This lesson’s rule is in <b class="c0">green</b>; rules from earlier lessons have their own colours.</p>${earlierSwitch(id)}<ol class="cards">${need.map(card).join('')}</ol>
      <div class="send${t.ready ? '' : ' idle'}"><span>${t.done ? 'You have passed this lesson.' : t.ready ? `${t.ready} ready to send${t.left + t.again ? `, ${t.left + t.again} still to record` : ''}` : t.waiting && !t.left && !t.again ? 'All sent. Your teacher will listen to them.' : `${t.left + t.again} still to record`}</span>${t.ready ? `<button class="btn main" data-act="send" data-l="${id}">Send ${t.ready} to my teacher</button>` : ''}</div>
      ${rest.length ? `<details class="more"><summary>${plural(rest.length, 'more example')} to practise</summary><ol class="mini">${rest.map(e => `<li>${verse(e, false, true)}${stopNote(e)}${board(e)}<div class="row"><span class="hint">${surahAyah(e)}</span>${husary(e)}</div></li>`).join('')}</ol></details>` : ''}`;
  }
  function record(x) {
    const card = $('#c-' + CSS.escape(x)), key = me.id + ':' + x, sid = me.id;
    if (REC.busy) return;
    const old = card.innerHTML;
    card.classList.add('live');
    card.insertAdjacentHTML('beforeend', '<div class="live-bar"><span class="lvl"><i></i></span><b class="secs">0s</b><button class="btn rec" data-act="stopRec">Stop</button><button class="link" data-act="dropRec">Cancel</button></div>');
    const lv = card.querySelector('.lvl i'), sc = card.querySelector('.secs');
    const back = m => { card.classList.remove('live'); card.innerHTML = old; if (m) toast(m); draw(); };
    const T = TIMINGS[x] ? Math.max(TIMINGS[x].d, 1) * 1.02 : 0, yours = card.querySelector('.cmp .yours'), names = card.querySelector('.cmp .names');
    card.querySelectorAll('.lens, .cmp .hint').forEach(n => n.remove()); let t0 = -1;
    if (yours) { yours.innerHTML = '<div class="wrow mine"><div class="track live-track"></div></div>'; if (names.children.length < 2) names.insertAdjacentHTML('beforeend', '<span>You</span>'); }
    REC.start(x, (v, s) => { lv.style.width = v * 100 + '%'; sc.textContent = Math.floor(s) + 's';
      if (t0 < 0 && v > 0.12) t0 = s;                          // the wave starts with the voice, not with the button
      if (yours && t0 >= 0 && s - t0 < T) yours.querySelector('.track').insertAdjacentHTML('beforeend', `<u style="right:${(s - t0) / T * 100}%;height:${Math.max(4, v * 92)}%"></u>`); },
      async r => { if (!r) return back(); if (!me || me.id !== sid) return; drafts[x] = r; delete cmp['d:' + x]; await LOCAL.set('drafts', key, r).catch(() => toast('This browser can’t keep the recording if you close the page, so send it before you leave.')); back(); lineUp(exById[x], 'd:' + x, () => recording('d:' + x)).catch(() => 0); },
      e => back({ short: 'That was too short. Press Record, recite, then press Stop.', silent: 'We couldn’t hear anything. Check the microphone and try again.', nomic: 'This browser can’t record. Open the site in Chrome, Safari or Edge.' }[e.message]
        || (/NotAllowed|Security/.test(e.name) ? 'The microphone is blocked. Allow it for this site in your browser’s settings, then try again.' : /NotFound/.test(e.name) ? 'No microphone was found on this device.' : 'The recording didn’t work. Please try again.')));
  }
  async function send(id) {
    let n = 0; const list = required(id).filter(x => drafts[x] && !(recs[x] && recs[x].status === 'passed'));
    try {
      for (const x of list) {
        const d = drafts[x], r = recs[x], k = me.id + '_' + x;
        await DB.commit([{ set: 'recs/' + k, data: { sid: me.id, cid: me.cid || '', lid: id, ex: x, status: 'waiting', at: DB.now, n: r ? r.n + (r.status === 'again' ? 1 : 0) : 1, dur: d.dur, pk: d.pk, fb: [], prevFb: r ? (r.status === 'again' ? r.fb : r.prevFb || []) : [] } }, { set: 'audio/' + k, data: { sid: me.id, mp3: d.mp3 } }]);
        delete drafts[x]; if (cmp['d:' + x]) cmp['r:' + x] = cmp['d:' + x]; else delete cmp['r:' + x]; delete cmp['d:' + x]; await LOCAL.del('drafts', me.id + ':' + x).catch(() => 0); n++;
      }
      if (me.cid && !(board1(me.cid, id).sent || {})[me.id] && required(id).every(x => recs[x] || list.includes(x))) await DB.commit([{ merge: `boards/${me.cid}_${id}`, data: { cid: me.cid, lid: id, sent: { [me.id]: DB.now } } }]).catch(e => console.warn(e));
      toast(n + ' sent to your teacher.');
    } finally { draw(); }
  }

  // ---------- teacher: home ----------
  function teacherHome() {
    if (!isSuper() && !classes.length) return noClass();
    const B = bundles(true), n = Object.keys(recs).length, top = B.slice(0, 3);
    const said = n ? [`${plural(n, 'recording')} to listen to`, ''] : !classes.length ? ['Make your first class', 'Then add your students and release a lesson to them.'] : !students.length ? ['Add your students', 'Each one gets a username and password.'] : ['You’re all caught up', 'New recordings appear here as soon as a student sends them.'];
    const go1 = n ? ['#/review', 'Start listening'] : !classes.length ? ['#/admin', 'Make a class'] : !students.length ? ['#/students', 'Add students'] : null;
    const tile = c => {
      const S = students.filter(s => s.cid === c.id).length, w = Object.values(recs).filter(r => r.cid === c.id).length, rel = L.map(l => l.id).filter(id => released(c.id).includes(id));
      const soon = rel.filter(id => dueOf(c.id, id) && !isLate(c.id, id)).sort((a, b) => dueOf(c.id, a).localeCompare(dueOf(c.id, b)))[0], id = soon || rel[rel.length - 1], sent = id ? Object.keys(board1(c.id, id).sent || {}).length : 0;
      return `<li class="panel"><h3><button class="link" data-act="seeClass" data-id="${c.id}">${esc(c.name)}</button></h3><p class="hint">${plural(S, 'student')}${w ? `, <b class="st wait">${w} to mark</b>` : ''}</p>
        ${id ? `<a class="now-on" href="#/class/${c.id}/${id}"><small>${soon ? dueText(dueOf(c.id, id)) : 'Latest lesson'}</small><b>${num[id]}. ${name(byId[id])}</b><span class="prog"><i style="width:${S ? Math.min(100, sent / S * 100) : 0}%"></i></span><small>${sent} of ${S} submitted</small></a>` : `<p class="hint">No lessons released yet.</p><button class="btn soft" data-act="seeClass" data-id="${c.id}">Release a lesson</button>`}</li>`;
    };
    return `<div class="band">${ayah()}</div><section class="next home"><div><p>As-salāmu ʿalaykum, ${esc(me.name)}</p><h1>${said[0]}</h1>${said[1] ? `<p>${said[1]}</p>` : ''}${go1 ? `<a class="btn main" href="${go1[0]}">${go1[1]}</a>` : ''}</div>
      ${top.length ? `<ol class="waiting">${top.map(b => `<li><a href="#/review/${b.k}"><b>${esc(stu(b.sid).name)}</b><span>${name(byId[b.lid])}</span><small>${plural(b.list.length, 'recording')}, ${ago(b.at)}</small></a></li>`).join('')}</ol>` : ''}</section>
      ${classes.length ? `<h2>${isSuper() ? 'Classes' : classes.length > 1 ? 'My classes' : 'My class'}</h2><ul class="tiles">${classes.map(tile).join('')}</ul>` : ''}`;
  }

  // ---------- teacher: review ----------
  const bundles = every => {                                     // waiting recordings grouped by student and lesson, oldest first
    const m = {}; for (const r of Object.values(recs)) { if (!every && !inView(r.cid)) continue; const k = r.sid + '/' + r.lid; (m[k] = m[k] || { k, sid: r.sid, lid: r.lid, list: [], at: r.at }).list.push(r); if (r.at < m[k].at) m[k].at = r.at; }
    return Object.values(m).sort((a, b) => a.at - b.at);
  };
  const stu = sid => students.find(s => s.id === sid) || { name: 'Removed student', id: sid };
  const picker = (now = view, every = true) => {                                      // choose one class to look at, when there is more than one
    const o = [...(every ? [['all', isSuper() ? 'All classes' : 'All my classes']] : []), ...classes.map(c => [c.id, c.name]), ...(isSuper() && students.some(s => !s.cid) ? [['none', 'No class']] : [])];
    return o.length > (every ? 2 : 1) ? `<label class="picker">Class<select data-act="view">${o.map(([v, n]) => `<option value="${v}"${v === now ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>` : '';
  };
  const noClass = () => '<div class="empty"><h1>You don’t have a class yet</h1><p>A super admin needs to give you one. It will appear here straight away.</p></div>';
  function reviewPage(sid, lid) {
    if (!isSuper() && !classes.length) return noClass();
    const B = bundles(), direct = sid && bundles(true).find(b => b.k === sid + '/' + lid); if (direct && !B.some(b => b.k === direct.k)) B.unshift(direct);
    if (!B.length) return `<div class="phead"><h1>Review</h1>${picker()}</div><div class="empty"><h1>Nothing to listen to</h1><p>${students.length ? 'Recordings appear here as soon as a student sends them.' : 'Start by adding your students. Each one gets a username and password.'}</p>${students.length ? '' : '<a class="btn main" href="#/students">Add students</a>'}</div>`;
    const cur = B.find(b => b.k === sid + '/' + lid) || (sid ? null : innerWidth > 860 ? B[0] : null);
    const side = `<aside class="queue${cur ? ' has' : ''}"><h2>Waiting for you</h2><ol>${B.map(b => `<li><a href="#/review/${b.k}"${cur && b.k === cur.k ? ' aria-current="true"' : ''}><b>${esc(stu(b.sid).name)}</b>${classes.length > 1 ? `<small>${esc(className(stu(b.sid).cid))}</small>` : ''}<span>${name(byId[b.lid])}</span><small>${plural(b.list.length, 'recording')}, ${ago(b.at)}</small></a></li>`).join('')}</ol></aside>`;
    const top = `<div class="phead${cur ? ' cur' : ''}"><h1>Review</h1>${picker()}</div>`;
    if (!cur) return top + `<div class="desk">${side}<section>${sid ? '<p class="pad">That set is finished. Choose another.</p>' : ''}</section></div>`;
    const l = byId[cur.lid], ord = l.e.map(e => e.id), list = cur.list.sort((a, b) => ord.indexOf(a.ex) - ord.indexOf(b.ex)), n = list.filter(r => ready(r.id)).length;
    return top + `<div class="desk">${side}<section><p class="back only-small"><a href="#/review">All waiting</a></p><h2 class="who-now">${esc(stu(cur.sid).name)}</h2><p class="lead">${classes.length > 1 ? esc(className(stu(cur.sid).cid)) + ', ' : ''}${name(l)} <span lang="ar" dir="rtl" class="ar">${l.ar}</span></p>
      ${earlierSwitch(cur.lid)}
      <ol class="cards">${list.map(r => markCard(r)).join('')}</ol>
      <div class="send${n ? '' : ' idle'}"><span>${n} of ${list.length} marked</span><button class="btn soft" data-act="passAll" data-k="${cur.k}">Pass all unmarked</button><button class="btn main" data-act="sendMarks" data-k="${cur.k}"${n ? '' : ' disabled'}>Send ${plural(n, 'result')}</button></div></section></div>`;
  }
  const mk = id => marks[id] || { v: '', fb: [], note: '' };
  const ready = id => { const m = mk(id); return m.v === 'passed' || (m.v === 'again' && (m.fb.length || m.note.trim())); };
  const slips4 = x => [...new Set(replies(x, 'fail'))].filter(t => !RESPONSES.any.includes(t)).map(t => name(byId[x]) + ': ' + t);   // the comments of an earlier rule, each with its name in front
  function markCard(r, redo) {
    const e = exById[r.ex], m = mk(r.id), l = r.lid;
    const prior = (e && e.p) || [], tab = prior.includes(m.tab) ? m.tab : l;      // earlier rules that occur in this very example
    const opts = !m.v ? [] : tab === l ? [...new Set(replies(l, m.v === 'passed' ? 'pass' : 'fail'))] : slips4(tab);
    return `<li class="card mark ${m.v}" id="m-${r.id}"><div class="meta"><span>${e ? surahAyah(e) : ''}${r.n > 1 ? `, attempt ${r.n}` : ''}</span><span>${ago(r.at)}</span></div>${e ? verse(e) + stopNote(e) : ''}
      ${r.prevFb && r.prevFb.length ? `<div class="teacher"><b>Last time you said</b>${chips(r.prevFb)}</div>` : ''}
      <div class="take"><button class="btn icon main" data-play="r:${r.id}" aria-label="Play the student’s recording">${I.play}</button>${wave('r:' + r.id, r.pk)}<span class="hint">${r.dur}s</span>${e ? husary(e) : ''}</div>${e ? slot(e, 'r:' + r.id) : ''}
      <div class="verdict" role="group" aria-label="Your decision"><button class="btn v-pass" data-v="passed" data-id="${r.id}" aria-pressed="${m.v === 'passed'}">Pass</button><button class="btn v-again" data-v="again" data-id="${r.id}" aria-pressed="${m.v === 'again'}">Record again</button></div>
      ${m.v ? `<div class="replies"><p class="hint">${m.v === 'passed' ? 'Add a comment if you like' : 'Tell them why: choose one or more, or write your own'}</p>${prior.length ? `<div class="tabs" role="group" aria-label="Comments about">${[l, ...prior].map(x => { const n = m.fb.filter(f => x === l ? !about(f) : f.startsWith(name(byId[x]) + ': ')).length; return `<button class="tab ${x === l ? 'c0' : hue(x)}" data-tab="${x}" data-id="${r.id}" aria-pressed="${tab === x}">${x === l ? 'This lesson' : name(byId[x])}${n ? ` (${n})` : ''}</button>`; }).join('')}</div>${tab === l ? '' : `<p class="hint">${name(byId[tab])} was taught in lesson ${num[tab]} and comes up in this example.</p>`}` : ''}${opts.map(o => `<button class="chip" data-chip="${esc(o)}" data-id="${r.id}" aria-pressed="${m.fb.includes(o)}">${comment(o)}</button>`).join('')}<textarea rows="2" maxlength="500" data-note="${r.id}" placeholder="Your own words" aria-label="Your own words">${esc(m.note)}</textarea></div>` : ''}${redo || ''}</li>`;
  }
  const repaint = () => { const y = scrollY; draw(); scrollTo(0, y); };
  async function saveMarks(list) {
    const ok = list.filter(r => ready(r.id)), sids = [...new Set(ok.map(r => r.sid))];
    for (let i = 0; i < ok.length; i += 200) await DB.commit(ok.slice(i, i + 200).map(r => { const m = mk(r.id); return { up: 'recs/' + r.id, data: { status: m.v, fb: m.fb.concat(m.note.trim() ? [m.note.trim()] : []), by: me.name, marked: DB.now } }; }));
    ok.forEach(r => delete marks[r.id]);
    for (const s of sids) await countDone(s);
    for (const k of new Set(ok.map(r => (r.cid || '') + '|' + r.lid))) await tot(...k.split('|'));
    return ok.length;
  }
  const recsOf = sid => DB.list('recs', isSuper() ? { sid } : { sid, cid: stu(sid).cid });
  async function countDone(sid) {
    if (!students.some(s => s.id === sid)) return;
    const R = Object.fromEntries((await recsOf(sid)).map(r => [r.ex, r]));
    await DB.commit([{ up: 'students/' + sid, data: { done: L.filter(l => tally(l.id, R).done).map(l => l.id) } }]);
  }

  // ---------- teacher: students ----------
  const WORDS = ['qamar', 'shams', 'najm', 'bahr', 'jabal', 'nahr', 'zahra', 'rummaan', 'tamr', 'noor', 'qalam', 'kitaab', 'baab', 'safeena', 'hilaal', 'matar'];
  const rnd = n => crypto.getRandomValues(new Uint32Array(1))[0] % n;
  const newPw = () => WORDS[rnd(WORDS.length)] + '-' + WORDS[rnd(WORDS.length)] + '-' + (1000 + rnd(9000));
  const uid12 = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => (b % 36).toString(36)).join('');
  async function makeLogin(sid, username) {                   // a fresh login each time, so a new password also locks out the old one
    const pw = newPw(), email = username + '.' + uid12().slice(0, 6) + '@students.example.com';
    const uid = await DB.makeUser(email, pw);
    return { uid, pw, ops: [{ set: 'accounts/' + uid, data: { sid } }, { set: 'logins/' + username, data: { email, sid } }] };
  }
  async function addStudent(nm, cid, extra) {
    const taken = new Set(students.map(s => s.username)), base = nm.normalize('NFD').toLowerCase().replace(/[^a-z0-9 ]/g, '').trim().split(/\s+/).slice(0, 2).join('').slice(0, 16) || 'student';
    let u = base, i = 1; while (taken.has(u) || await DB.get('logins/' + u)) u = base + (++i);
    const sid = (extra && extra.id) || uid12(), g = await makeLogin(sid, u), data = { name: nm, cid: cid || '', username: u, uid: g.uid, active: true, done: [], added: DB.now, ...(extra && extra.data) };
    await DB.commit([{ set: 'students/' + sid, data }, ...g.ops]);
    if (!students.some(s => s.id === sid)) students.push({ id: sid, ...data });
    return { name: nm, username: u, pw: g.pw };
  }
  const address = () => location.origin === 'null' || location.protocol === 'file:' ? '' : location.origin + location.pathname;
  const slipView = u => slips && (!u || slips.length === 1 && slips[0].username === u) ? `<section class="panel slips"><h2>${slips.length === 1 ? 'New login' : plural(slips.length, 'new login')}</h2><p>Print or copy these now. Passwords are not kept anywhere, but you can always make a new one.</p><div class="slipgrid">${slips.map(s => `<div class="slip"><b>${esc(s.name)}</b><span>Username <code>${esc(s.username)}</code></span><span>Password <code>${esc(s.pw)}</code></span>${address() ? `<small>${esc(address())}</small>` : ''}</div>`).join('')}</div><div class="row noprint"><button class="btn main" data-act="print">Print</button><button class="btn soft" data-act="copySlips">Copy as text</button><button class="btn soft" data-act="closeSlips">Done</button></div></section>` : '';
  const classPick = (nm, val, none) => `<select name="${nm}" required>${none ? `<option value="-"${val ? '' : ' selected'}>No class yet</option>` : ''}${classes.map(c => `<option value="${c.id}"${c.id === val ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`;
  function studentsPage() {
    const sup = isSuper(); if (!sup && !classes.length) return noClass();
    if (!sup && view === 'all') view = classes[0].id;
    const list = students.filter(s => inView(s.cid)), one = cls(view); let g = null;
    for (const id of picked) if (!list.some(s => s.id === id)) picked.delete(id);
    return `${slipView()}<h1>${one ? esc(one.name) : sup ? 'Classes' : 'My classes'}</h1>${picker(view, sup)}${one ? lessonsOf(one) : sup && classes.length ? '<p class="lead">Choose a class to release lessons to it and see who has submitted.</p>' : ''}${one ? '<h2>Students</h2>' : ''}
      ${list.length ? `<div class="scroll"><table><thead><tr>${sup ? '<th><span class="vh">Tick</span></th>' : ''}<th>Name</th><th>Username</th><th>Lessons passed</th><th>Waiting</th></tr></thead><tbody>${list.map(s => { const k = s.cid || '', h = k !== g ? `<tr class="grp"><th colspan="5">${esc(className(k))}</th></tr>` : ''; g = k; const rel = released(k), total = rel.length, d = (s.done || []).filter(x => rel.includes(x)).length, w = Object.values(recs).filter(r => r.sid === s.id).length; return h + `<tr>${sup ? `<td><input type="checkbox" data-act="tick" data-id="${s.id}" aria-label="Tick ${esc(s.name)}"${picked.has(s.id) ? ' checked' : ''}></td>` : ''}<td><a href="#/students/${s.id}">${esc(s.name)}</a>${s.active ? '' : ' <span class="st again">Paused</span>'}</td><td>${esc(s.username)}</td><td><span class="prog sm"><i style="width:${total ? d / total * 100 : 0}%"></i></span>${d} of ${total}</td><td>${w || ''}</td></tr>`; }).join('')}</tbody></table></div>` : ''}
      <details class="more"${list.length ? '' : ' open'}><summary>Add students</summary><form class="panel" data-form="add"><label>Names, one on each line<textarea name="names" rows="3" required></textarea></label>${sup || classes.length > 1 ? `<label>Class${classPick('cid', view.length > 4 ? view : sup ? '' : classes[0].id, sup)}</label>` : `<input type="hidden" name="cid" value="${classes[0].id}">`}<button class="btn main">Add and make logins</button></form></details>
      ${sup && picked.size ? `<form class="send" data-form="move"><span>${picked.size} ticked</span><label class="inline">Move to ${classPick('cid', '', true)}</label><button class="btn main">Move</button></form>` : ''}`;
  }
  function lessonsOf(c) {                                     // the lessons released to one class, and a box to release another
    const rel = L.filter(l => released(c.id).includes(l.id)), rest = L.filter(l => open(l.id) && !released(c.id).includes(l.id)), S = students.filter(s => s.cid === c.id); let g = '';
    return `<section class="panel"><h2>Lessons for this class</h2>${rel.length ? `<ol class="given">${rel.map(l => { const w = new Set(Object.values(recs).filter(r => r.cid === c.id && r.lid === l.id).map(r => r.sid)).size, b = board1(c.id, l.id), d = dueOf(c.id, l.id); return `<li><a href="#/class/${c.id}/${l.id}"><span class="n">${num[l.id]}</span> ${name(l)}</a><span class="st${w ? ' wait' : ''}">${w ? plural(w, 'student') + ' to mark' : ''}</span><span class="st">${Object.keys(b.sent || {}).length} of ${S.length} submitted${b.marked ? `, average ${b.avg}%` : ''}</span><label class="due">Deadline<input type="date" data-act="due" data-c="${c.id}" data-l="${l.id}" value="${d}"></label><button class="link" data-act="takeBack" data-c="${c.id}" data-l="${l.id}">Take back</button></li>`; }).join('')}</ol>` : '<p>Nothing released yet, so these students see no lessons.</p>'}
      ${rest.length ? `<form class="row" data-form="release" data-c="${c.id}"><label class="grow">Release a lesson<select name="l">${rest.map(l => { const h = l.g !== g ? (g ? '</optgroup>' : '') + `<optgroup label="${l.g}">` : ''; g = l.g; return `${h}<option value="${l.id}">${num[l.id]}. ${name(l)}</option>`; }).join('')}</optgroup><option value="*">All the remaining lessons</option></select></label><label>Deadline (optional)<input type="date" name="due"></label><button class="btn main">Release to ${esc(c.name)}</button></form>` : '<p class="hint">Every lesson has been released.</p>'}</section>`;
  }
  const setDue = (cid, lids, d) => { const due = Object.fromEntries(lids.map(l => [l, d])), c = cls(cid); if (c) c.due = { ...c.due, ...due }; return DB.commit([{ merge: 'classes/' + cid, data: { due } }]); };
  let track = null;                                           // the class and lesson being followed: {k, R, off}
  function untrack() { if (track) { track.off(); track = null; } }
  function trackPage(cid, lid) {                              // who has sent this lesson, and who hasn't
    const c = cls(cid), l = byId[lid], k = cid + '/' + lid; if (!c || !l) return '<p class="pad">That class isn’t in your list. <a href="#/students">Back</a></p>';
    if (!track || track.k !== k) { untrack(); const t = track = { k, R: null, off: () => 0 }; t.off = DB.watch('recs', { cid, lid }, null, x => { t.R = x; if (track === t) draw(true); }, e => toast(why(e))); }
    const S = students.filter(s => s.cid === cid), need = required(lid).length;
    const list = S.map(s => { const R = Object.fromEntries((track.R || []).filter(r => r.sid === s.id).map(r => [r.ex, r])), t = tally(lid, R), at = Object.values(R).reduce((m, r) => r.at > m ? r.at : m, 0), w = Object.values(R).filter(r => r.status === 'waiting').length;
      const all = required(lid).every(x => R[x]), when = (board1(cid, lid).sent || {})[s.id] || (all && at), late = all ? isLate(cid, lid, when) : isLate(cid, lid);
      return { s, t, at, w, all, late, v: score(lid, R), got: Object.keys(R).length, o: w ? 0 : t.done ? 4 : t.again ? 2 : t.passed ? 1 : 3 }; }).sort((a, b) => a.o - b.o || a.s.name.localeCompare(b.s.name));
    const sent = list.filter(x => x.all).length, b = board1(cid, lid), V = list.map(x => x.v).filter(v => v !== null), avg = V.length ? Math.round(V.reduce((a, c) => a + c, 0) / V.length) : 0;
    if (track.R && (Object.keys(b.sent || {}).length !== sent || (b.marked || 0) !== V.length || (b.avg || 0) !== avg) && track.fix !== sent + '/' + V.length + '/' + avg) { track.fix = sent + '/' + V.length + '/' + avg; tot(cid, lid).catch(() => 0); }
    return `<p class="back"><a href="#/students">${esc(c.name)}</a></p><h1>${name(l)}</h1><p class="arh" lang="ar" dir="rtl">${l.ar}</p>${released(cid).includes(lid) ? '' : '<p class="hint">This lesson isn’t released to the class at the moment.</p>'}
      ${l.e.some(e => e.p) ? `<label class="switch"><input type="checkbox" data-act="plain" data-c="${cid}" data-l="${lid}"${classEarlier(cid, lid) ? ' checked' : ''}><span>Colour the rules from earlier lessons for this class<small>Students can still switch it for themselves while they practise.</small></span></label>` : ''}
      ${!track.R ? '<p class="quiet">Loading…</p>' : !S.length ? '<p class="lead">This class has no students yet.</p>' : `<div class="stats"><div><b>${Math.round(sent / S.length * 100)}%</b><span>${sent} of ${plural(S.length, 'student')} submitted</span></div><div><b>${V.length ? avg + '%' : '–'}</b><span>average score</span></div><div><b>${list.filter(x => x.t.done).length}</b><span>passed</span></div><div><label class="due">Deadline<input type="date" data-act="due" data-c="${cid}" data-l="${lid}" value="${dueOf(cid, lid)}"></label></div></div><p class="hint">Score: 100% for a recording passed first time, 80% the second time, 60% the third, then 50%.</p><ul class="track-list">${list.map(({ s, t, at, w, all, late, v, got }) => `<li><a href="#/students/${s.id}">${esc(s.name)}</a><span>${w ? `<span class="st wait">${all ? 'Submitted' : `Sent ${got} of ${need} so far`}, ${w} to mark</span>` : t.done ? '<span class="st pass">Passed</span>' : t.again ? `<span class="st again">${t.again} to record again</span>` : t.passed ? `<span class="st">${t.passed} of ${need} passed</span>` : '<span class="st">Not submitted yet</span>'}${late ? `<b class="late">${all ? 'Late' : 'Overdue'}</b>` : ''}${v !== null ? `<small>Score ${v}%</small>` : ''}${at ? `<small>${ago(at)}</small>` : ''}</span>${w ? `<a class="btn main" href="#/review/${s.id}/${lid}">Mark ${w}</a>` : ''}</li>`).join('')}</ul>`}`;
  }
  const setLessons = (cid, ids) => { const lessons = L.map(l => l.id).filter(x => ids.includes(x)), c = cls(cid); if (c) c.lessons = lessons; return DB.commit([{ merge: 'classes/' + cid, data: { lessons } }]); };
  async function moveStudents(ids, cid) {                     // their recordings go with them, so the new teacher sees everything
    const again = new Set();
    for (const id of ids) {
      const R = await DB.list('recs', { sid: id });
      await DB.commit([{ up: 'students/' + id, data: { cid } }]);
      for (let i = 0; i < R.length; i += 400) await DB.commit(R.slice(i, i + 400).map(r => ({ up: 'recs/' + r.id, data: { cid } })));
      for (const r of R) { again.add((r.cid || '') + '|' + r.lid); again.add(cid + '|' + r.lid); }
    }
    for (const k of again) await tot(...k.split('|'));
  }
  function studentPage(sid) {
    const s = students.find(x => x.id === sid); if (!s) return '<p class="pad">This student isn’t in your list. <a href="#/students">All students</a></p>';
    if (!stuRecs || stuRecs.sid !== sid) { stuRecs = { sid, R: null }; recsOf(sid).then(x => { if (stuRecs.sid === sid) { stuRecs.R = Object.fromEntries(x.map(r => [r.ex, r])); draw(true); } }).catch(e => toast(why(e))); }
    const R = stuRecs.R;
    return `${slipView(s.username)}<p class="back"><a href="#/students">Back to the class</a></p><h1>${esc(s.name)}</h1><p class="lead">${esc(className(s.cid))}, username ${esc(s.username)}${s.active ? '' : ', paused'}</p>
      <div class="row"><button class="btn soft" data-act="newPw" data-id="${sid}">Make a new password</button><button class="btn soft" data-act="editStu" data-id="${sid}">Change name${isSuper() ? ' or class' : ''}</button><button class="btn soft" data-act="pause" data-id="${sid}">${s.active ? 'Pause login' : 'Turn login back on'}</button>${isSuper() ? `<button class="btn danger" data-act="delStu" data-id="${sid}">Delete student</button>` : ''}</div>
      <h2>Lessons</h2>${!R ? '<p class="quiet">Loading…</p>' : `<div class="stlist">${L.filter(l => released(s.cid).includes(l.id) || l.e.some(e => R[e.id])).map(l => {
        const t = tally(l.id, R), mine = l.e.map(e => R[e.id]).filter(Boolean), c = t.done ? 'pass' : t.again ? 'again' : t.waiting ? 'wait' : '';
        const line = `<span class="n">${num[l.id]}</span><span class="t">${name(l)}</span><span class="st ${c}">${t.done ? 'Passed' : [t.passed && t.passed + ' passed', t.waiting && t.waiting + ' waiting', t.again && t.again + ' to do again'].filter(Boolean).join(', ') || 'Not started'}</span>`;
        return mine.length ? `<details${history === l.id ? ' open' : ''} data-hist="${l.id}"><summary>${line}</summary><ol class="mini">${mine.map(r => `<li>${verse(exById[r.ex])}<div class="take"><button class="btn icon" data-play="r:${r.id}" aria-label="Play recording">${I.play}</button>${wave('r:' + r.id, r.pk)}<span class="st ${{ passed: 'pass', again: 'again', waiting: 'wait' }[r.status]}">${{ passed: 'Passed', again: 'To do again', waiting: 'Waiting' }[r.status]}</span></div>${chips(r.fb)}${r.status === 'waiting' ? '' : `<button class="link" data-act="reopen" data-id="${r.id}">Mark this again</button>`}</li>`).join('')}</ol></details>` : `<div class="line">${line}</div>`;
      }).join('')}</div>`}`;
  }

  // ---------- teacher: lessons ----------
  const lessonsPage = () => `<h1>Lessons</h1><p class="lead">${isSuper() ? 'Open a lesson to choose which examples students record, change the ready-made responses, or switch it off. This applies to every class.' : 'Open a lesson to read it and change your own ready-made responses.'}</p><ol class="lessons">${L.map(l => `<li><a class="lesson" href="#/lessons/${l.id}"><span class="n">${num[l.id]}</span><span class="t">${l.t}${l.s ? `<small>${l.s}</small>` : ''}</span><span class="ar" lang="ar" dir="rtl">${l.ar}</span><span class="st ${open(l.id) ? '' : 'again'}">${open(l.id) ? plural(required(l.id).length, 'example') + ' to record' : 'Switched off'}</span></a></li>`).join('')}</ol>`;
  function lessonEdit(id) {
    const l = byId[id], need = required(id), sup = isSuper(), get = sup ? shared : replies;
    return `<p class="back"><a href="#/lessons">All lessons</a></p><h1>${name(l)}</h1><p class="arh" lang="ar" dir="rtl">${l.ar}</p>
      ${sup ? `<label class="switch"><input type="checkbox" data-act="openLesson" data-l="${id}"${open(id) ? ' checked' : ''}><span>Teachers can release this lesson to their classes</span></label>` : ''}
      <form data-form="replies" data-l="${id}"><h2>${sup ? 'Ready-made responses for every teacher' : 'Your ready-made responses'}</h2><p class="lead">One on each line. ${sup ? 'A teacher who has saved their own version keeps it.' : 'You tap these while marking. Other teachers don’t see your changes.'}</p><div class="two"><label>When it needs doing again<textarea name="fail" rows="11">${esc(get(id, 'fail').join('\n'))}</textarea></label><label>When it passes<textarea name="pass" rows="11">${esc(get(id, 'pass').join('\n'))}</textarea></label></div><div class="row"><button class="btn main">Save responses</button>${(sup ? conf[id] && (conf[id].fail || conf[id].pass) : own[id]) ? `<button type="button" class="btn soft" data-act="resetReplies" data-l="${id}">Go back to the ${sup ? 'original' : 'shared'} ones</button>` : ''}</div></form>
      ${sup ? `<h2>Examples to record</h2><p class="lead">Tap an example to add or remove it. Students record the chosen ones (${need.length} now) and can listen to all of them.</p><div class="pick">${l.e.map(e => `<button data-pick="${e.id}" data-l="${id}" aria-pressed="${need.includes(e.id)}">${verse(e)}</button>`).join('')}</div>` : ''}
      <h2>What students read</h2><article class="rule">${l.x.map(p => `<p>${p}</p>`).join('')}</article>
      <h2>Examples to teach from</h2>${earlierSwitch(id)}<ol class="mini teach">${l.e.map(e => `<li>${verse(e, true, true)}${stopNote(e)}${board(e)}<div class="row"><span class="hint">${surahAyah(e)}</span>${husary(e)}</div></li>`).join('')}</ol>`;
  }
  async function change(id, data) { const old = conf[id]; conf[id] = { ...old, ...data }; repaint(); try { await DB.commit([{ merge: 'lessons/' + id, data }]); } catch (e) { conf[id] = old; repaint(); throw e; } }

  // ---------- super admin ----------
  function adminPage() {
    if (!teachers) { teachers = []; DB.list('teachers').then(x => { teachers = x.sort(byName); draw(true); }).catch(e => toast(why(e))); }
    const boss = isOwner(), old = students.filter(s => s.group && !s.cid), loose = students.filter(s => !s.cid).length, has = (t, c) => (t.classes || []).includes(c);
    const sup = t => t.id === site.owner || t.super === true;
    return `<h1>Super admin</h1><p class="lead">${boss ? 'Only you and the super admins you choose can see this page.' : 'Only the owner and super admins can see this page.'}</p>
      <section class="panel"><h2>Classes</h2><form data-form="addClass" class="row"><label class="grow">New class<input name="name" required maxlength="40" placeholder="For example, Year 5 Boys"></label><button class="btn main">Make class</button></form>
        ${old.length ? `<p>${plural(old.length, 'student')} still use the old groups. <button class="link" data-act="fromGroups">Turn the groups into classes</button></p>` : ''}
        ${classes.map(c => { const n = students.filter(s => s.cid === c.id).length; return `<div class="klass"><div class="row"><h3>${esc(c.name)}</h3><button class="link" data-act="seeClass" data-id="${c.id}">${plural(n, 'student')}</button><span class="grow"></span><button class="link" data-act="renameClass" data-id="${c.id}">Rename</button><button class="link" data-act="delClass" data-id="${c.id}">Delete</button></div><p class="hint">${teachers.some(t => has(t, c.id)) ? 'Teachers of this class. Tap a name to add or remove them.' : 'No teacher yet. Tap a name to give them this class.'}</p><div class="row">${teachers.map(t => `<button class="tag" data-act="assign" data-t="${t.id}" data-c="${c.id}" aria-pressed="${has(t, c.id)}">${esc(t.name)}</button>`).join('')}</div></div>`; }).join('') || '<p class="hint">No classes yet. Make one, then choose its teacher.</p>'}
        ${loose && classes.length ? `<p class="hint">${plural(loose, 'student')} ${loose === 1 ? 'has' : 'have'} no class, so only super admins see them. <button class="link" data-act="seeClass" data-id="none">Put them in a class</button></p>` : ''}</section>
      <section class="panel"><h2>Teachers</h2><ul class="people">${teachers.map(t => { const mine = classes.filter(c => has(t, c.id)).map(c => c.name); return `<li><span><b>${esc(t.name)}</b> ${esc(t.email || '')}<small>${t.id === site.owner ? '<span class="st pass">Owner</span>' : t.super ? '<span class="st pass">Super admin</span>' : 'Teacher'}${mine.length ? ', ' + esc(mine.join(', ')) : sup(t) ? '' : ', no class yet'}</small></span>${boss && t.id !== site.owner ? `<button class="link" data-act="super" data-id="${t.id}">${t.super ? 'Remove super admin' : 'Make super admin'}</button><button class="link" data-act="owner" data-id="${t.id}">Make owner</button>` : ''}${t.id !== site.owner && (boss || !t.super || t.id === user.uid) ? `<button class="link" data-act="delTeacher" data-id="${t.id}">${t.id === user.uid ? 'Remove me' : 'Remove'}</button>` : ''}</li>`; }).join('')}</ul>
        <p class="hint">Teachers see only their own classes. Super admins see every class and this page. ${boss ? 'Only you can choose super admins. To hand the site to someone else, add them, make them the owner, then remove yourself.' : 'Only the owner can choose super admins.'}</p><button class="btn soft" data-act="addTeacher">Add a teacher</button></section>
      <form class="panel" data-form="site"><h2>The site</h2><label>Name of the site<input name="name" required maxlength="60" value="${esc(site.name)}"></label><button class="btn main">Save</button></form>
      <section class="panel"><h2>Backup</h2><p>A backup is one file with every class, student, result, response and recording. It can be restored into a new, empty copy of this site. Keep it private: it contains students’ voices.</p><div class="row"><button class="btn soft" data-act="backup">Download a backup</button><label class="btn soft file">Restore a backup<input type="file" accept=".json,application/json" data-act="restore"></label></div></section>
      <section class="panel"><h2>Space</h2><p>Firebase’s free plan holds about 1 GB, roughly 15,000 recordings of this kind. If it fills up, delete the recordings that have already passed. Results and comments stay.</p><button class="btn soft" data-act="tidy">Delete passed recordings</button></section>
      ${DB.demo ? '<section class="panel"><h2>Demo</h2><button class="btn danger" data-act="resetDemo">Clear the demo and start again</button></section>' : ''}`;
  }
  const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  async function backup() {
    const out = { kind: 'tajweed-practice', version: 2, made: new Date().toISOString(), site: { name: site.name }, lessons: Object.values(conf), classes, students: students.map(({ uid, ...s }) => s), recs: await DB.list('recs'), audio: {} };
    for (const r of out.recs) { const a = await DB.get('audio/' + r.id); if (a) out.audio[r.id] = b64(a.mp3); }
    const u = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: 'application/json' })), a = document.createElement('a');
    a.href = u; a.download = 'tajweed-backup-' + new Date().toISOString().slice(0, 10) + '.json'; a.click(); setTimeout(() => URL.revokeObjectURL(u), 60000);
    toast(`Backup made: ${plural(out.students.length, 'student')}, ${plural(out.recs.length, 'recording')}.`);
  }
  async function restore(file) {
    let b; try { b = JSON.parse(await file.text()); } catch (e) { b = {}; }
    if (b.kind !== 'tajweed-practice') return toast('That file isn’t a backup from this site.');
    if (students.length) return toast('A backup can only be restored into a site with no students yet.');
    if (!await ask(`<h2>Restore this backup?</h2><p>${plural(b.students.length, 'student')} and ${plural(b.recs.length, 'recording')}. Every student gets a new password, which you can print afterwards.</p>`, 'Restore')) return;
    const got = [];
    try {
      for (const { id, ...x } of b.lessons) { if (byId[id]) { conf[id] = x; await DB.commit([{ set: 'lessons/' + id, data: x }]); } }
      const C = (b.classes || []).slice(), old = {};
      if (!b.classes) for (const g of new Set(b.students.map(s => s.group).filter(Boolean))) { old[g] = uid12(); C.push({ id: old[g], name: g, lessons: L.map(l => l.id) }); }   // backups from before there were classes
      for (const { id, ...x } of C) await DB.commit([{ set: 'classes/' + id, data: x }]);
      const home = Object.fromEntries(b.students.map(s => [s.id, s.cid || old[s.group] || '']));
      for (const s of b.students) { toast(`Restoring ${s.name}…`); got.push(await addStudent(s.name, home[s.id], { id: s.id, data: { active: s.active !== false, done: s.done || [] } })); slips = got; }
      for (const { id, ...r } of b.recs) {
        const data = { ...r, cid: home[r.sid] || '', at: new Date(r.at) }; if (r.marked) data.marked = new Date(r.marked);
        await DB.commit([{ set: 'recs/' + id, data }, ...(b.audio[id] ? [{ set: 'audio/' + id, data: { sid: r.sid, mp3: unb64(b.audio[id]) } }] : [])]);
      }
      for (const k of new Set(b.recs.map(r => (home[r.sid] || '') + '|' + r.lid))) await tot(...k.split('|'));
      await DB.commit([{ merge: 'config/site', data: { ...b.site, owner: site.owner } }]); site = { ...site, ...b.site };
      toast('Backup restored.');
    } finally { if (got.length) go('#/students'); }
  }

  // ---------- demo ----------
  async function seed() {
    await DB.commit([{ set: 'config/site', data: { name: 'Lantern Academy Tajweed', owner: 'demo-teacher' } }, { set: 'teachers/demo-teacher', data: { name: 'Owner', email: 'owner@example.com', super: true } },
      { set: 'students/demostudent1', data: { name: 'Example Student', cid: 'democlass1', username: 'example', uid: 'demo-student', active: true, done: [] } }, { set: 'accounts/demo-student', data: { sid: 'demostudent1' } }, { set: 'logins/example', data: { email: 'x' } }]);
  }

  async function seedClass() {
    await DB.commit([{ set: 'teachers/demo-teacher2', data: { name: 'Class Teacher', email: 'teacher@example.com', classes: ['democlass1'] } }, { set: 'classes/democlass1', data: { name: 'Class A', lessons: ['1', '2', '9'] } }, { set: 'classes/democlass2', data: { name: 'Class B', lessons: [] } }, { merge: 'students/demostudent1', data: { cid: 'democlass1' } },
      { set: 'students/demostudent2', data: { name: 'Second Student', cid: 'democlass2', username: 'second', uid: 'demo-none', active: true, done: [] } }, { set: 'logins/second', data: { email: 'y' } }]);
    await moveStudents(['demostudent1'], 'democlass1');
  }

  // ---------- what every button does ----------
  const act = {
    out: () => DB.signOut(), reload: () => location.reload(),
    demoStudent: () => DB.enter('demo-student'), demoTeacher: () => DB.enter('demo-teacher2'), demoOwner: () => DB.enter('demo-teacher'),
    swap: b => { location.hash = '#/'; return DB.enter(b.dataset.u); },
    async forgot() { const f = await ask('<h2>Reset your password</h2><p>For teachers only. Students should ask their teacher for a new password.</p><label>Your email<input name="email" type="email" required></label>', 'Email me a link'); if (f) { await DB.resetEmail(f.email.trim()); toast('If that email has a teacher account, a link is on its way.'); } },
    stopRec: () => REC.stop(), dropRec: () => REC.stop(true),
    send: b => send(b.dataset.l),
    passAll(b) { bundles(true).find(x => x.k === b.dataset.k).list.forEach(r => { if (!mk(r.id).v) marks[r.id] = { v: 'passed', fb: [], note: '' }; }); repaint(); },
    async sendMarks(b) { const B = bundles(true).find(x => x.k === b.dataset.k), n = await saveMarks(B.list); stuRecs = null; toast(`${plural(n, 'result')} sent to ${stu(B.sid).name}.`); const r = route()[0]; if (n === B.list.length && (!r || r === 'review')) go(came.startsWith('#/class') ? came : '#/review'); else draw(); },
    async reopen(b) { const r = stuRecs.R[Object.keys(stuRecs.R).find(k => stuRecs.R[k].id === b.dataset.id)]; await DB.commit([{ up: 'recs/' + r.id, data: { status: 'waiting' } }]); await countDone(r.sid); await tot(r.cid, r.lid); stuRecs = null; go(`#/review/${r.sid}/${r.lid}`); },
    print: () => print(), closeSlips: () => { slips = null; draw(); },
    async copySlips() { await navigator.clipboard.writeText(slips.map(s => `${s.name}\nUsername: ${s.username}\nPassword: ${s.pw}${address() ? '\n' + address() : ''}`).join('\n\n')); toast('Copied.'); },
    async newPw(b) { const s = stu(b.dataset.id); if (!await ask(`<h2>New password for ${esc(s.name)}?</h2><p>The old one stops working straight away.</p>`, 'Make a new password')) return; const g = await makeLogin(s.id, s.username); await DB.commit([{ up: 'students/' + s.id, data: { uid: g.uid } }, { del: 'accounts/' + s.uid }, ...g.ops]); slips = [{ name: s.name, username: s.username, pw: g.pw }]; draw(); scrollTo(0, 0); },
    async editStu(b) { const s = stu(b.dataset.id), f = await ask(`<h2>Change details</h2><label>Name<input name="name" required maxlength="60" value="${esc(s.name)}"></label>${isSuper() ? `<label>Class${classPick('cid', s.cid, true)}</label>` : ''}`, 'Save'); if (!f) return; await DB.commit([{ up: 'students/' + s.id, data: { name: f.name.trim() } }]); if (f.cid) { const c = f.cid === '-' ? '' : f.cid; if (c !== (s.cid || '')) { await moveStudents([s.id], c); stuRecs = null; } } draw(); },
    async pause(b) { const s = stu(b.dataset.id); await DB.commit([{ up: 'students/' + s.id, data: { active: !s.active } }]); toast(s.active ? s.name + ' can’t use the site until you turn the login back on.' : s.name + ' can use the site again.'); },
    async delStu(b) { const s = stu(b.dataset.id); if (!await ask(`<h2>Delete ${esc(s.name)}?</h2><p>Their results and every recording of their voice are deleted for good. This can’t be undone.</p>`, 'Delete student', true)) return; const R = await DB.list('recs', { sid: s.id }); for (let i = 0; i < R.length; i += 200) await DB.commit(R.slice(i, i + 200).flatMap(r => [{ del: 'recs/' + r.id }, { del: 'audio/' + r.id }])); await DB.commit([{ del: 'students/' + s.id }, { del: 'accounts/' + s.uid }, { del: 'logins/' + s.username }]); for (const l of new Set(R.map(r => r.lid))) await tot(s.cid, l); go('#/students'); toast(s.name + ' has been deleted.'); },
    async resetReplies(b) { const id = b.dataset.l; if (isSuper()) { const { fail, pass, id: _, ...x } = conf[id]; await DB.commit([{ set: 'lessons/' + id, data: x }]); conf[id] = x; } else { const x = { ...own }; delete x[id]; await DB.commit([{ set: 'replies/' + user.uid, data: { lessons: x } }]); own = x; } draw(); toast(isSuper() ? 'The original responses are back.' : 'The shared responses are back.'); },
    async addTeacher() { const f = await ask(`<h2>Add a teacher</h2><label>Name<input name="name" required maxlength="60"></label><label>Email<input name="email" type="email" required></label><label>First password, at least 8 characters<input name="pw" required minlength="8" autocomplete="off"></label>${classes.length ? `<label>Class${classPick('cid', '', true)}</label>` : ''}<p class="hint">They can change the password with “I forgot my password” on the sign-in page. You can give them more classes afterwards.</p>`, 'Add teacher'); if (!f) return; const uid = await DB.makeUser(f.email.trim(), f.pw); await DB.commit([{ set: 'teachers/' + uid, data: { name: f.name.trim(), email: f.email.trim(), super: false, classes: f.cid && f.cid !== '-' ? [f.cid] : [] } }]); teachers = null; draw(); toast(f.name + ' can now sign in.'); },
    async super(b) { const t = teachers.find(x => x.id === b.dataset.id), on = !t.super; if (!await ask(`<h2>${on ? 'Make' : 'Stop'} ${esc(t.name)} ${on ? 'a super admin' : 'being a super admin'}?</h2><p>${on ? 'They will see every class, student and recording, and this page. They can make classes, add and remove teachers, and delete students.' : 'They will see only the classes they are given.'}</p>`, on ? 'Make super admin' : 'Remove super admin')) return; await DB.commit([{ merge: 'teachers/' + t.id, data: { super: on } }]); t.super = on; draw(); },
    async assign(b) { const t = teachers.find(x => x.id === b.dataset.t), c = b.dataset.c, now = ((await DB.get('teachers/' + t.id)) || t).classes || [], next = now.includes(c) ? now.filter(x => x !== c) : now.concat(c); await DB.commit([{ merge: 'teachers/' + t.id, data: { classes: next } }]); t.classes = next; if (teachers) repaint(); },
    takeBack: b => setLessons(b.dataset.c, released(b.dataset.c).filter(x => x !== b.dataset.l)).then(() => { draw(); toast('Students no longer see that lesson. Their recordings are kept.'); }),
    seeClass: b => { view = b.dataset.id; go('#/students'); },
    async renameClass(b) { const c = classes.find(x => x.id === b.dataset.id), f = await ask(`<h2>Rename this class</h2><label>Name<input name="name" required maxlength="40" value="${esc(c.name)}"></label>`, 'Save'); if (f) await DB.commit([{ merge: 'classes/' + c.id, data: { name: f.name.trim() } }]); },
    async delClass(b) { const c = classes.find(x => x.id === b.dataset.id), ids = students.filter(s => s.cid === c.id).map(s => s.id); if (!await ask(`<h2>Delete ${esc(c.name)}?</h2><p>${ids.length ? `Its ${plural(ids.length, 'student')} and their results are kept, but only super admins will see them until you put them in another class.` : 'It has no students.'}</p>`, 'Delete class', true)) return; await moveStudents(ids, ''); for (const t of await DB.list('teachers')) if ((t.classes || []).includes(c.id)) await DB.commit([{ up: 'teachers/' + t.id, data: { classes: t.classes.filter(x => x !== c.id) } }]);   // teachers let go of it first
      await DB.commit([{ del: 'classes/' + c.id }, ...Object.values(boards).filter(x => x.cid === c.id).map(x => ({ del: 'boards/' + x.id }))]); teachers = null; if (view === c.id) view = 'all'; draw(); toast(c.name + ' has been deleted.'); },
    async fromGroups() { const S = students.filter(s => s.group && !s.cid); for (const g of new Set(S.map(s => s.group))) { const c = classes.find(x => x.name === g), id = c ? c.id : uid12(); if (!c) await DB.commit([{ set: 'classes/' + id, data: { name: g, lessons: [] } }]); await moveStudents(S.filter(s => s.group === g).map(s => s.id), id); } toast('Done. Now choose a teacher for each class.'); },
    async owner(b) { const t = teachers.find(x => x.id === b.dataset.id); if (!await ask(`<h2>Make ${esc(t.name)} the owner?</h2><p>There is only one owner. You stay a super admin, but they could remove you, and only they can choose super admins or pass ownership on.</p>`, 'Make owner')) return; await DB.commit([{ merge: 'teachers/' + t.id, data: { super: true } }, { merge: 'teachers/' + user.uid, data: { super: true } }, { merge: 'config/site', data: { owner: t.id } }]); t.super = true; teachers.forEach(x => { if (x.id === user.uid) x.super = true; }); site.owner = t.id; draw(); },
    async delTeacher(b) { const t = teachers.find(x => x.id === b.dataset.id), self = t.id === user.uid; if (!await ask(`<h2>Remove ${self ? 'yourself' : esc(t.name)}?</h2><p>${self ? 'You' : 'They'} will no longer be able to see the students or their recordings.</p>`, 'Remove', true)) return; await DB.commit([{ del: 'teachers/' + t.id }]); teachers = null; if (self) await DB.signOut().catch(() => 0); else draw(); },
    backup: () => backup(),
    async tidy() { const R = (await DB.list('recs', 'status', 'passed')); if (!R.length) return toast('There are no passed recordings to delete.'); if (!await ask(`<h2>Delete ${plural(R.length, 'passed recording')}?</h2><p>The sound is deleted for good. Results and comments stay.</p>`, 'Delete recordings', true)) return; for (let i = 0; i < R.length; i += 400) await DB.commit(R.slice(i, i + 400).map(r => ({ del: 'audio/' + r.id }))); toast('Deleted.'); },
    async resetDemo() { await DB.reset(); await DB.signOut(); location.hash = '#/'; location.reload(); }
  };
  document.addEventListener('click', ev => {
    const b = ev.target.closest('button'); if (!b) return;
    const d = b.dataset;
    if (d.play) {
      const [k, x] = [d.play[0], d.play.slice(2)];
      if (REC.busy) return;
      PLAY.toggle(d.play, async () => k === 'h' ? HUSARY(x) : recording(d.play))
        .catch(e => { if (e.name !== 'AbortError') toast(e.message === 'gone' ? 'This recording has been deleted to save space. The result is still kept.' : k === 'h' ? 'The recitation couldn’t be played. Check your connection.' : why(e)); });
    } else if (d.part) { if (!REC.busy) PLAY.toggle('x:' + d.part, () => d.part[0] === 'h' ? HUSARY(d.part.slice(2)) : recording(d.part), [+d.a, +d.b]).catch(e => { if (e.name !== 'AbortError') toast(why(e)); }); }
    else if (d.line) busy(b, () => lineUp(exById[d.e], d.line, () => recording(d.line)).catch(e => toast(e.message === 'gone' ? 'This recording has been deleted to save space.' : why(e))));
    else if (d.show) { const v = b.closest('li').querySelector(`.verse[data-v="${d.in}"]`); v.querySelectorAll('i').forEach(i => i.classList.toggle('flash', i.dataset.r === d.show)); clearTimeout(v.t); v.t = setTimeout(() => v.querySelectorAll('.flash').forEach(i => i.classList.remove('flash')), 2500); }
    else if (d.rec) record(d.rec);
    else if (d.v) { const m = mk(d.id); marks[d.id] = m.v === d.v ? { v: '', fb: [], note: m.note } : { v: d.v, fb: [], note: m.note }; repaint(); }
    else if (d.tab) { const m = mk(d.id); m.tab = d.tab; marks[d.id] = m; repaint(); const v = $(`#m-${CSS.escape(d.id)} .verse`); if (v) v.querySelectorAll('i').forEach(i => i.classList.toggle('flash', i.dataset.r === (d.tab === d.id.split('_').pop().split('-')[0] ? '0' : d.tab))); setTimeout(() => v && v.querySelectorAll('.flash').forEach(i => i.classList.remove('flash')), 2500); }
    else if (d.chip) { const m = mk(d.id); m.fb = m.fb.includes(d.chip) ? m.fb.filter(x => x !== d.chip) : m.fb.concat(d.chip); repaint(); }
    else if (d.pick) { const n = required(d.l), nx = n.includes(d.pick) ? n.filter(x => x !== d.pick) : byId[d.l].e.map(e => e.id).filter(x => n.includes(x) || x === d.pick); if (!nx.length) return toast('Keep at least one example. To close the lesson, switch it off instead.'); change(d.l, { rec: nx }).catch(e => toast(why(e))); }
    else if (d.act && act[d.act]) busy(b, () => act[d.act](b));
  });
  document.addEventListener('input', ev => { const n = ev.target.dataset && ev.target.dataset.note; if (n) { mk(n).note = ev.target.value; const b = $('[data-act="sendMarks"]'); if (b) { const c = bundles(true).find(x => x.k === b.dataset.k).list.filter(r => ready(r.id)).length; b.disabled = !c; b.textContent = 'Send ' + plural(c, 'result'); b.parentNode.firstElementChild.textContent = b.parentNode.firstElementChild.textContent.replace(/^\d+/, c); b.parentNode.classList.toggle('idle', !c); } } });
  document.addEventListener('toggle', ev => { if (ev.target.dataset && ev.target.dataset.hist) { if (ev.target.open) history = ev.target.dataset.hist; else if (history === ev.target.dataset.hist) history = null; } }, true);
  document.addEventListener('change', ev => {
    const t = ev.target;
    if (t.dataset.act === 'earlier') { const l = t.dataset.l; saved(earlierKey(l), role === 'student' ? { v: t.checked, base: classEarlier(me.cid, l) } : t.checked); repaint(); }
    if (t.dataset.act === 'plain') { const c = cls(t.dataset.c), l = t.dataset.l, off = !t.checked; c.plain = { ...c.plain, [l]: off }; busy(null, () => DB.commit([{ merge: 'classes/' + c.id, data: { plain: { [l]: off } } }]).then(() => toast(off ? 'Only this lesson’s rule is coloured for the class.' : 'Earlier rules are coloured for the class.'))); }
    if (t.dataset.act === 'due') { if (t.value && t.value < '2020') return; busy(null, () => setDue(t.dataset.c, [t.dataset.l], t.value).then(() => { t.blur(); draw(); toast(t.value ? 'Deadline set: end of ' + dueEnd(t.value).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) + '.' : 'Deadline removed.'); })); }
    if (t.dataset.act === 'view') { view = t.value; if (route()[0] !== 'students') location.hash = '#/review'; draw(); }
    if (t.dataset.act === 'tick') { if (t.checked) picked.add(t.dataset.id); else picked.delete(t.dataset.id); repaint(); }
    if (t.dataset.act === 'openLesson') change(t.dataset.l, { closed: !t.checked }).catch(e => toast(why(e)));
    if (t.dataset.act === 'restore' && t.files[0]) { const f = t.files[0]; t.value = ''; busy(null, () => restore(f)); }
  });
  const forms = {
    async login(f) { gateMsg = ''; homeFirst(); let id = f.id.trim().toLowerCase(); try { if (!id.includes('@')) { const l = /^[a-z0-9]+$/.test(id) && await DB.get('logins/' + id); if (!l) throw new Error('user-not-found'); id = l.email; } await DB.signIn(id, f.pw); } catch (e) { gateMsg = why(e); const v = f.id; draw(); $('[name=id]').value = v; $('[name=pw]').focus(); } },
    async setup(f) {
      settingUp = true;
      try { const uid = await DB.signUp(f.email.trim(), f.pw).catch(async e => { if (!/email-already/.test(e.code)) throw e; await DB.signIn(f.email.trim(), f.pw); return user.uid; });   // a second try after a failed one
        await DB.commit([{ set: 'teachers/' + uid, data: { name: f.name.trim(), email: f.email.trim(), super: true, classes: [] } }, { set: 'config/site', data: { name: f.site.trim(), owner: uid, made: DB.now } }]);
        settingUp = false; location.hash = '#/admin'; await begin({ uid, email: f.email }); }
      catch (e) { settingUp = false; toast(why(e)); }
    },
    async add(f) {
      const names = f.names.split('\n').map(x => x.trim().slice(0, 60)).filter(Boolean), got = [];
      try { for (const n of names) { toast(`Adding ${n}…`); got.push(await addStudent(n, f.cid === '-' ? '' : f.cid)); } toast(plural(got.length, 'student') + ' added.'); }
      finally { if (got.length) { slips = got; document.activeElement.blur(); draw(); scrollTo(0, 0); } }
    },
    async release(f, el) { const c = el.dataset.c, now = released(c), add = f.l === '*' ? L.map(l => l.id) : [f.l]; await setLessons(c, now.concat(add)); if (f.due) await setDue(c, add.filter(x => !now.includes(x)), f.due); document.activeElement.blur(); draw(); toast(f.l === '*' ? 'All lessons released.' : name(byId[f.l]) + ' released.'); },
    async addClass(f, el) { const n = f.name.trim(); if (classes.some(c => c.name.toLowerCase() === n.toLowerCase())) return toast('There is already a class with that name.'); await DB.commit([{ set: 'classes/' + uid12(), data: { name: n, lessons: [] } }]); document.activeElement.blur(); el.reset(); draw(); },
    async move(f) { const ids = [...picked], c = f.cid === '-' ? '' : f.cid; await moveStudents(ids, c); picked.clear(); draw(); toast(`${plural(ids.length, 'student')} moved to ${className(c)}.`); },
    async replies(f, el) { const l = k => f[k].split('\n').map(x => x.trim()).filter(Boolean); if (!l('fail').length) return toast('Keep at least one response for recordings that need doing again.'); const id = el.dataset.l, x = { fail: l('fail'), pass: l('pass') }; if (isSuper()) { await change(id, x); if (own[id]) { const o = { ...own }; delete o[id]; own = o; await DB.commit([{ set: 'replies/' + user.uid, data: { lessons: o } }]); } } else { const o = { ...own, [id]: x }; await DB.commit([{ set: 'replies/' + user.uid, data: { lessons: o } }]); own = o; draw(); } toast('Responses saved.'); },
    async site(f) { const data = { name: f.name.trim() }; await DB.commit([{ merge: 'config/site', data }]); Object.assign(site, data); draw(); toast('Saved.'); }
  };
  document.addEventListener('submit', ev => { const el = ev.target, k = el.dataset.form; if (!k) return; ev.preventDefault(); busy(el.querySelector('.btn.main'), () => forms[k](Object.fromEntries(new FormData(el)), el)); });
  addEventListener('beforeunload', e => { if (REC.busy) e.preventDefault(); });
  DB.onUser(begin);
})();
