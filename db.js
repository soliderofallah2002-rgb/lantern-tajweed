// Writes: {set: path, data}, {merge: path, data}, {up: path, data} (only if it still exists), {del: path}.
// The only file that talks to a database. Everything else uses window.DB, so the site can run
// on Firebase or as a demo inside one browser.
(function () {
  'use strict';

  // ---------- small storage inside this browser: unsent recordings, and the demo's data ----------
  const idb = new Promise((ok, no) => {
    const r = indexedDB.open('tajweed-practice', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('drafts'); r.result.createObjectStore('demo'); };
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  const run = async (store, mode, f) => {
    const db = await idb;
    return new Promise((ok, no) => { const t = db.transaction(store, mode), q = f(t.objectStore(store)); t.oncomplete = () => ok(q && q.result); t.onerror = () => no(t.error); });
  };
  window.LOCAL = {
    get: (s, k) => run(s, 'readonly', o => o.get(k)),
    set: (s, k, v) => run(s, 'readwrite', o => o.put(v, k)),
    del: (s, k) => run(s, 'readwrite', o => o.delete(k)),
    async all(s, prefix) {                                  // {key: value} for keys starting with prefix
      const keys = (await run(s, 'readonly', o => o.getAllKeys())).filter(k => k.startsWith(prefix)), out = {};
      for (const k of keys) out[k.slice(prefix.length)] = await this.get(s, k);
      return out;
    },
    clear: s => run(s, 'readwrite', o => o.clear())
  };

  const NOW = { __now: 1 };
  const cfg = window.FIREBASE_CONFIG || {};
  const demo = !cfg.apiKey || /[?&]demo\b/.test(location.search);

  // ---------- Firebase ----------
  function firebaseDB() {
    const F = window.FB, app = F.initializeApp(cfg), auth = F.getAuth(app);
    const fs = F.initializeFirestore(app, { ignoreUndefinedProperties: true });
    const emu = cfg.emulator;                               // only used when testing on a developer's computer
    if (emu) { F.connectAuthEmulator(auth, 'http://127.0.0.1:' + emu.auth, { disableWarnings: true }); F.connectFirestoreEmulator(fs, '127.0.0.1', emu.firestore); }
    const ref = p => F.doc(fs, p);
    const inn = v => v === NOW ? F.serverTimestamp() : v instanceof Uint8Array ? F.Bytes.fromUint8Array(v) : v instanceof Date ? F.Timestamp.fromDate(v)
      : Array.isArray(v) ? v.map(inn) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, inn(x)])) : v;
    const out = v => v instanceof F.Bytes ? v.toUint8Array() : v instanceof F.Timestamp ? v.toDate()
      : Array.isArray(v) ? v.map(out) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, out(x)])) : v;
    const rows = s => s.docs.map(d => ({ id: d.id, ...out(d.data({ serverTimestamps: 'estimate' })) }));
    const q = (c, f, v) => !f ? F.collection(fs, c) : F.query(F.collection(fs, c), ...(typeof f === 'object' ? Object.entries(f) : [[f, v]]).map(([k, x]) => F.where(k, '==', x)));   // f: one field name, or {field: value, ...}
    return {
      demo: false, now: NOW,
      onUser: cb => F.onAuthStateChanged(auth, u => cb(u && { uid: u.uid, email: u.email })),
      signIn: (email, pw) => F.signInWithEmailAndPassword(auth, email, pw),
      signUp: async (email, pw) => (await F.createUserWithEmailAndPassword(auth, email, pw)).user.uid,
      signOut: () => F.signOut(auth),
      resetEmail: email => F.sendPasswordResetEmail(auth, email),
      async makeUser(email, pw) {                           // makes a login for someone else without signing this teacher out
        const a2 = F.initializeApp(cfg, 'maker' + Math.random()), au = F.getAuth(a2);
        if (emu) F.connectAuthEmulator(au, 'http://127.0.0.1:' + emu.auth, { disableWarnings: true });
        try { return (await F.createUserWithEmailAndPassword(au, email, pw)).user.uid; } finally { await F.signOut(au).catch(() => 0); await F.deleteApp(a2); }
      },
      async get(p) { const s = await F.getDoc(ref(p)); return s.exists() ? { id: s.id, ...out(s.data()) } : null; },
      async list(c, f, v) { return rows(await F.getDocs(q(c, f, v))); },
      watch(c, f, v, cb, err) { return F.onSnapshot(q(c, f, v), s => cb(rows(s)), err || (e => console.warn(e))); },
      watchDoc(p, cb, err) { return F.onSnapshot(ref(p), s => cb(s.exists() ? { id: s.id, ...out(s.data({ serverTimestamps: 'estimate' })) } : null), err || (e => console.warn(e))); },
      async commit(ops) {
        const b = F.writeBatch(fs);
        for (const o of ops) { if (o.del) b.delete(ref(o.del)); else if (o.up) b.update(ref(o.up), inn(o.data)); else if (o.merge) b.set(ref(o.merge), inn(o.data), { merge: true }); else b.set(ref(o.set), inn(o.data)); }
        await b.commit();
      }
    };
  }

  // ---------- the demo: the same functions, kept in this browser ----------
  function demoDB() {
    let D = {}, user = null, cbs = [], watchers = [];
    const load = LOCAL.get('demo', 'data').then(x => { D = x || {}; }).catch(() => 0);
    const save = () => LOCAL.set('demo', 'data', D).catch(() => 0);
    const inn = v => v === NOW ? new Date() : Array.isArray(v) || v instanceof Uint8Array || v instanceof Date || !v || typeof v !== 'object' ? v : Object.fromEntries(Object.entries(v).filter(e => e[1] !== undefined).map(([k, x]) => [k, inn(x)]));
    const list = (c, f, v) => Object.keys(D).filter(k => k.startsWith(c + '/')).map(k => ({ id: k.slice(c.length + 1), ...D[k] })).filter(d => !f || (typeof f === 'object' ? Object.entries(f).every(([k, x]) => d[k] === x) : d[f] === v));
    const flat = v => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && !(v instanceof Uint8Array);
    const deep = (a, b) => { const o = { ...a }; for (const k in b) o[k] = flat(b[k]) && flat(o[k]) ? deep(o[k], b[k]) : b[k]; return o; };   // the same as Firestore's merge
    const one = p => D[p] ? { id: p.split('/')[1], ...D[p] } : null;
    const ping = () => [...watchers].forEach(w => w.cb(w.p ? one(w.p) : list(w.c, w.f, w.v)));
    const tell = () => cbs.forEach(f => f(user));
    return {
      demo: true, now: NOW,
      onUser: cb => { cbs.push(cb); load.then(() => { const u = sessionStorage.getItem('demoUser'); user = u ? { uid: u } : null; cb(user); }); },
      async enter(uid) { await load; user = { uid }; sessionStorage.setItem('demoUser', uid); tell(); },
      signIn: async () => { throw new Error('demo'); }, signUp: async () => 'demo-teacher', resetEmail: async () => 0,
      async signOut() { user = null; sessionStorage.removeItem('demoUser'); tell(); },
      makeUser: async () => 'demo-' + Math.random().toString(36).slice(2, 10),
      async get(p) { await load; return D[p] ? { id: p.split('/')[1], ...D[p] } : null; },
      async list(c, f, v) { await load; return list(c, f, v); },
      watch(c, f, v, cb) { const w = { c, f, v, cb }; watchers.push(w); load.then(() => cb(list(c, f, v))); return () => { watchers = watchers.filter(x => x !== w); }; },
      watchDoc(p, cb) { const w = { p, cb }; watchers.push(w); load.then(() => cb(one(p))); return () => { watchers = watchers.filter(x => x !== w); }; },
      async commit(ops) { await load; for (const o of ops) { if (o.del) delete D[o.del]; else if (o.up) { if (D[o.up]) D[o.up] = { ...D[o.up], ...inn(o.data) }; } else if (o.merge) D[o.merge] = deep(D[o.merge], inn(o.data)); else D[o.set] = inn(o.data); } await save(); ping(); },
      async reset() { D = {}; await LOCAL.clear('demo'); await LOCAL.clear('drafts'); }
    };
  }

  window.DB = demo ? demoDB() : firebaseDB();
})();
