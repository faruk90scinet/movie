/* Faruk's Movie Zone — shared helpers: password lock, movie list, watch history, TV remote navigation */
(function () {
  'use strict';
  const FMZ = window.FMZ = {};

  const ua = navigator.userAgent;
  FMZ.isTV = /SMART-TV|SmartTV|Tizen|Web0S|webOS|NetCast|BRAVIA|AFT[A-Z]|Android TV|GoogleTV|CrKey|HbbTV|Opera TV|VIDAA|Hisense|Toshiba|TSBNetTV|PhilipsTV|Large Screen/i.test(ua);
  // Android TV boxes/browsers (e.g. TV Bro) often look like a tablet: Android, not "Mobile", no touch screen
  if (!FMZ.isTV && /TV ?Bro/i.test(ua)) FMZ.isTV = true;
  if (!FMZ.isTV && /Android/i.test(ua) && !/Mobile/i.test(ua) && !('ontouchstart' in window) && !(navigator.maxTouchPoints > 0)) FMZ.isTV = true;
  FMZ.isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const root = document.documentElement;
  if (FMZ.isTV) root.classList.add('tv');

  /* Layout decided by the real screen shape: landscape → sidebar on the right, player fits the screen height */
  function layout() {
    const w = window.innerWidth, h = window.innerHeight;
    const wide = FMZ.isTV || (w > h && w >= 600);
    root.classList.toggle('wide', wide);
    root.classList.toggle('narrow', !wide);
    const bar = document.querySelector('.topbar');
    const room = h - (bar ? bar.offsetHeight : 50) - 110;   // leave space for the movie title under the player
    root.style.setProperty('--pmax', Math.max(320, Math.round(room * 16 / 9)) + 'px');
    const ep = document.getElementById('epTop');
    const epRoom = h - (bar ? bar.offsetHeight : 50) - (ep && !ep.hidden ? ep.offsetHeight : 140) - 90;
    root.style.setProperty('--pmax-ep', Math.max(320, Math.round(epRoom * 16 / 9)) + 'px');
  }
  layout();
  window.addEventListener('resize', layout);
  document.addEventListener('DOMContentLoaded', layout);

  /* Screen text size (S / M / L), remembered on this device */
  const UI_SIZES = [['S', .85], ['M', 1], ['L', 1.18]];
  let uiIdx = 1;
  try { const v = localStorage.getItem('fmz-ui'); if (v != null && UI_SIZES[+v]) uiIdx = +v; } catch (e) { }
  const applyUi = () => document.documentElement.style.setProperty('--ui', UI_SIZES[uiIdx][1]);
  applyUi();
  document.addEventListener('DOMContentLoaded', () => {
    const bar = document.querySelector('.topbar');
    if (!bar) return;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'ui-size'; b.title = 'Text size';
    const label = () => { b.innerHTML = 'Aa<b>' + UI_SIZES[uiIdx][0] + '</b>'; };
    label();
    b.addEventListener('click', () => {
      uiIdx = (uiIdx + 1) % UI_SIZES.length;
      try { localStorage.setItem('fmz-ui', uiIdx); } catch (e) { }
      applyUi(); label();
    });
    bar.appendChild(b);
  });

  FMZ.esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ================= Locked library: password → key → movie list ================= */
  const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const toB64 = buf => btoa(String.fromCharCode.apply(null, new Uint8Array(buf)));
  const subtle = window.crypto && window.crypto.subtle;
  let KEY = null, catalogPromise = null;

  /* The newest list comes from the FMZ Live Worker (seconds after a Dropbox change).
     If that cannot be reached, the copy on GitHub is used. */
  const LIVE = 'https://fmz-live.faruk90scinet.workers.dev';
  const RAW = 'https://raw.githubusercontent.com/faruk90scinet/movie/main/';
  let source = null, liveV = 0;
  function timed(url, ms) {
    const c = window.AbortController ? new AbortController() : null, t = c && setTimeout(() => c.abort(), ms);
    return fetch(url, { cache: 'no-store', signal: c ? c.signal : undefined })
      .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).finally(() => clearTimeout(t));
  }
  async function loadSource() {
    try {
      const j = await timed(LIVE + '/live', 4000);
      if (j.keys && j.cat) { liveV = j.v; return { keys: j.keys, cat: b64(j.cat) }; }
    } catch (e) { }
    const [k, c] = await Promise.all([fetch('data/keys.json', { cache: 'no-cache' }), fetch('data/c.bin', { cache: 'no-cache' })]);
    if (!k.ok || !c.ok) throw new Error('list ' + (k.ok ? c.status : k.status));
    return { keys: await k.json(), cat: await c.arrayBuffer() };
  }
  const hex = buf => Array.from(new Uint8Array(buf), x => x.toString(16).padStart(2, '0')).join('');
  function digest(bytes, label) {
    const l = new TextEncoder().encode(label), u = new Uint8Array(bytes.length + l.length);
    u.set(bytes); u.set(l, bytes.length);
    return subtle.digest('SHA-256', u);
  }
  async function tryKek(rawKek, keys) {
    const kek = await subtle.importKey('raw', rawKek, 'AES-GCM', false, ['decrypt']);
    for (const e of keys.entries) {
      const blob = b64(e);
      try {
        const pt = await subtle.decrypt({ name: 'AES-GCM', iv: blob.subarray(0, 12) }, kek, blob.subarray(12));
        const o = JSON.parse(new TextDecoder().decode(pt));
        const K = b64(o.k), kekBytes = new Uint8Array(rawKek);
        return {
          key: await subtle.importKey('raw', K, 'AES-GCM', false, ['decrypt']), name: o.n,
          gate: hex(await digest(K, 'fmz-progress-gate')),                       // proves "has access" to the Worker
          pid: hex(await digest(kekBytes, 'fmz-progress-id')),                   // this person's own place
          pkey: await subtle.importKey('raw', await digest(kekBytes, 'fmz-progress-key'), 'AES-GCM', false, ['encrypt', 'decrypt'])
        };
      } catch (err) { }
    }
    return null;
  }
  async function decrypt(buf) {
    const u = new Uint8Array(buf);
    return subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12) }, KEY, u.subarray(12));
  }

  /** Shows the password screen until a correct password is entered. Resolves with {key, name}. */
  function askPassword(keys, message) {
    return new Promise(resolve => {
      const box = document.createElement('div');
      box.className = 'login';
      box.innerHTML = `<form class="login-card" autocomplete="off">
          <div class="login-logo"><b>FMZ</b>Faruk's Movie Zone</div>
          <h1>Enter your password</h1>
          <p class="login-msg">${FMZ.esc(message || 'Ask Faruk for a password. You only need it once on this device.')}</p>
          <div class="login-field"><input id="loginPw" type="password" inputmode="text" autocomplete="current-password" placeholder="Password" aria-label="Password">
          <button type="button" class="login-eye" aria-label="Show password">👁</button></div>
          <button class="btn primary login-go" type="submit">Enter</button>
          <p class="login-err" hidden></p>
        </form>`;
      document.body.appendChild(box);
      document.documentElement.classList.add('locked');
      const input = box.querySelector('input'), err = box.querySelector('.login-err'), go = box.querySelector('.login-go');
      box.querySelector('.login-eye').onclick = () => { input.type = input.type === 'password' ? 'text' : 'password'; input.focus(); };
      box.querySelector('form').onsubmit = async e => {
        e.preventDefault();
        const pw = input.value.trim();
        if (!pw) return;
        go.disabled = true; go.textContent = 'Checking…'; err.hidden = true;
        try {
          const base = await subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
          const raw = await subtle.deriveBits({ name: 'PBKDF2', salt: b64(keys.salt), iterations: keys.iter, hash: 'SHA-256' }, base, 256);
          const ok = await tryKek(raw, keys);
          if (ok) {
            try { localStorage.setItem('fmz-kek', toB64(raw)); localStorage.setItem('fmz-name', ok.name || ''); } catch (x) { }
            box.remove(); document.documentElement.classList.remove('locked');
            FMZ.welcome = ok.name;
            resolve(ok); return;
          }
          err.textContent = 'Wrong password. Please try again.';
        } catch (x) { err.textContent = 'Something went wrong. Please try again.'; }
        err.hidden = false; go.disabled = false; go.textContent = 'Enter'; input.select();
      };
      setTimeout(() => input.focus(), 50);
    });
  }

  FMZ.unlock = async function () {
    if (!subtle) throw new Error('This browser is too old or the page is not on https.');
    source = source || await loadSource();
    const keys = source.keys;
    let saved = null;
    try { saved = localStorage.getItem('fmz-kek'); } catch (e) { }
    if (saved) {
      const ok = await tryKek(b64(saved), keys);
      if (ok) return ok;
      try { localStorage.removeItem('fmz-kek'); } catch (e) { }
      return askPassword(keys, 'Your access has changed. Please enter your password again.');
    }
    return askPassword(keys);
  };

  let catText = '';
  async function openCatalog(src) {
    catText = new TextDecoder().decode(await decrypt(src.cat));
    const cat = JSON.parse(catText);
    cat.movies = cat.movies || []; cat.series = cat.series || [];
    cat.series.forEach(s => s.eps.forEach(e => { e.series = s; }));
    return cat;
  }
  /** The decrypted movie list: {movies:[…], series:[…], jolsa:{…}} */
  FMZ.loadCatalog = function () {
    if (!catalogPromise) catalogPromise = (async () => {
      const ok = await FMZ.unlock();
      KEY = ok.key; FMZ.userName = ok.name;
      const [cat] = await Promise.all([openCatalog(source), startSync(ok)]);
      return cat;
    })();
    return catalogPromise;
  };

  /** Keeps an open page fresh: calls onChange(newList) when the list really changed */
  FMZ.watchChanges = function (onChange) {
    let busy = false;
    async function look() {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const { v } = await timed(LIVE + '/v', 6000);
        if (v && v !== liveV) {
          const j = await timed(LIVE + '/live', 8000);
          const saved = localStorage.getItem('fmz-kek');
          const ok = saved && await tryKek(b64(saved), j.keys);
          if (!ok) { location.reload(); return; }          // access was changed: ask for the password again
          const before = catText;
          KEY = ok.key; me = ok;
          const cat = await openCatalog({ cat: b64(j.cat) });
          liveV = j.v;
          catalogPromise = Promise.resolve(cat);
          if (catText !== before) onChange(cat);
        }
      } catch (e) { } finally { busy = false; }
    }
    setInterval(look, 10000);
    document.addEventListener('visibilitychange', look);
  };

  /* ---- "Continue watching" follows the person, not the device ----
     Positions are encrypted with a key made from the person's own password, then kept by the Worker. */
  let me = null, rev = 0, dirty = false, busySync = false, lastPush = 0, pushTimer = 0, onRemote = null;
  let skew = 0; try { skew = +localStorage.getItem('fmz-skew') || 0; } catch (e) { }
  const now = () => Date.now() + skew;                    // the Worker's clock: a TV's own clock can be wrong
  const wait = ms => new Promise(r => setTimeout(r, ms));

  async function askWorker(data) {
    const c = window.AbortController ? new AbortController() : null, t = c && setTimeout(() => c.abort(), 8000);
    try {
      const r = await fetch(LIVE + '/progress', { method: 'POST', body: JSON.stringify({ g: me.gate, id: me.pid, base: rev, data }), signal: c ? c.signal : undefined, keepalive: true });
      if (!r.ok) throw new Error(r.status);
      const j = await r.json();
      skew = j.now - Date.now();
      if (Math.abs(skew) < 3000) skew = 0;
      LSset('fmz-skew', skew);
      return j;
    } finally { clearTimeout(t); }
  }
  /** Joins what another device saved with what is here: the newest entry wins. Returns true if something here changed. */
  function merge(d) {
    const p = LSget('fmz-progress', {}), w = LSget('fmz-watched', {}), s = LSget('fmz-series', {});
    const before = JSON.stringify([p, w, s]);
    for (const k in d.p || {}) if (!p[k] || d.p[k].at > p[k].at) p[k] = d.p[k];
    for (const k in d.w || {}) if (!w[k] || d.w[k] > w[k]) w[k] = d.w[k];
    for (const k in d.s || {}) if (!s[k] || d.s[k].at > s[k].at) s[k] = d.s[k];
    for (const k in p) if (w[k] && w[k] >= p[k].at) delete p[k];      // finished later on another device
    const after = JSON.stringify([p, w, s]);
    if (after === before) return false;
    LSset('fmz-progress', p); LSset('fmz-watched', w); LSset('fmz-series', s);
    return true;
  }
  async function readRemote(j) {
    rev = j.rev;
    if (!j.data) return false;
    const u = b64(j.data);
    const pt = await subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12) }, me.pkey, u.subarray(12));
    return merge(JSON.parse(new TextDecoder().decode(pt)));
  }
  async function pull() {
    if (!me || busySync) return;
    busySync = true;
    try { const j = await askWorker(null); if (j.rev !== rev && await readRemote(j) && onRemote) onRemote(); }
    catch (e) { } finally { busySync = false; }
    if (dirty) push();
  }
  async function push() {
    if (!me || busySync) return;
    clearTimeout(pushTimer); pushTimer = 0;
    busySync = true; dirty = false; lastPush = Date.now();
    let changed = false;
    try {
      for (let i = 0; i < 4; i++) {
        const old = now() - 400 * 86400000, keep = (o, at) => { for (const k in o) if (at(o[k]) < old) delete o[k]; return o; };
        const text = JSON.stringify({ p: keep(LSget('fmz-progress', {}), x => x.at), w: keep(LSget('fmz-watched', {}), x => x), s: keep(LSget('fmz-series', {}), x => x.at) });
        const iv = window.crypto.getRandomValues(new Uint8Array(12));
        const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, me.pkey, new TextEncoder().encode(text)));
        let bin = ''; iv.forEach(x => { bin += String.fromCharCode(x); }); ct.forEach(x => { bin += String.fromCharCode(x); });
        const j = await askWorker(btoa(bin));
        if (!j.conflict) { rev = j.rev; break; }
        changed = await readRemote(j) || changed;          // another device saved first: join both and try again
      }
    } catch (e) { dirty = true; if (!pushTimer) pushTimer = setTimeout(push, 15000); }
    finally { busySync = false; }
    if (changed && onRemote) onRemote();
  }
  /** Something changed here: send it now (pause) or at most every 10 seconds (while playing) */
  function changedHere(soon) {
    dirty = true;
    if (soon || Date.now() - lastPush > 10000) push();
    else if (!pushTimer) pushTimer = setTimeout(push, 10000 - (Date.now() - lastPush));
  }
  FMZ.saveNow = () => { if (dirty) changedHere(true); };
  FMZ.onRemoteProgress = f => { onRemote = f; };
  async function startSync(ok) {
    me = ok;
    // Another person on this device starts with their own list
    const owner = LSget('fmz-owner', null);
    if (owner && owner !== ok.name) ['fmz-progress', 'fmz-watched', 'fmz-series'].forEach(k => LSset(k, {}));
    LSset('fmz-owner', ok.name);
    const had = Object.keys(LSget('fmz-progress', {})).length + Object.keys(LSget('fmz-watched', {})).length;
    await Promise.race([pull(), wait(3000)]);              // never keep the site waiting for this
    if (had && !rev) changedHere(true);                    // first time: what this device already remembers
    setInterval(() => { if (!document.hidden) pull(); }, 20000);
    document.addEventListener('visibilitychange', () => { if (document.hidden) FMZ.saveNow(); else pull(); });
  }

  const fileCache = {};
  const getFile = url => fetch(url).then(r => { if (!r.ok) throw new Error('file ' + r.status); return r.arrayBuffer(); });
  FMZ.fileBytes = function (fid) {
    // A brand-new file can be on GitHub a minute before the website has it
    if (!fileCache[fid]) {
      const p = 'data/f/' + fid + '.bin';
      fileCache[fid] = getFile(p).catch(() => getFile(RAW + p)).then(decrypt);
      fileCache[fid].catch(() => { delete fileCache[fid]; });
    }
    return fileCache[fid];
  };
  FMZ.fileText = async fid => new TextDecoder().decode(await FMZ.fileBytes(fid));
  const urlCache = {};
  FMZ.fileURL = function (fid) {
    if (!urlCache[fid]) {
      urlCache[fid] = FMZ.fileBytes(fid).then(b => URL.createObjectURL(new Blob([b], { type: 'image/jpeg' })));
      urlCache[fid].catch(() => { delete urlCache[fid]; });
    }
    return urlCache[fid];
  };

  /** Fills every <img data-fid> / [data-bgfid] inside an element with its decrypted picture */
  FMZ.fillImages = function (scope) {
    (scope || document).querySelectorAll('[data-fid]').forEach(el => {
      const fid = el.dataset.fid; el.removeAttribute('data-fid');
      FMZ.fileURL(fid).then(u => { el.src = u; el.classList.add('ready'); }).catch(() => { });
    });
  };

  const TMDB_IMG = 'https://image.tmdb.org/t/p/';
  FMZ.tmdbImg = (p, size) => p ? TMDB_IMG + (size || 'w780') + p : '';

  /** Picture for a movie / series / episode: {src} or {fid} */
  FMZ.picture = function (it, big) {
    if (it.bd) return { src: FMZ.tmdbImg(it.bd, big ? 'w1280' : 'w780') };
    if (it.st) return { src: FMZ.tmdbImg(it.st, big ? 'original' : 'w500') };
    if (it.th) return { fid: it.th };
    if (it.series) return FMZ.picture(it.series, big);
    return {};
  };
  FMZ.imgTag = function (it, big, cls) {
    const p = FMZ.picture(it, big);
    if (p.src) return `<img class="${cls || ''} ready" src="${FMZ.esc(p.src)}" alt="" loading="lazy">`;
    if (p.fid) return `<img class="${cls || ''}" data-fid="${p.fid}" alt="">`;
    return `<div class="${cls || ''} noart" style="--h:${FMZ.hue(it.t || it.id)}"></div>`;
  };
  /** "Season 3", or nothing when the series has no season in its name */
  FMZ.season = s => s && (s.sx || s.season > 1) ? 'Season ' + s.season : '';
  FMZ.seriesName = s => s.t + (FMZ.season(s) ? ' · ' + FMZ.season(s) : '');

  /** The light of the picture falls on the whole page */
  FMZ.glow = function (it) {
    if (FMZ.isTV) return;
    let g = document.getElementById('glow');
    if (!g) { g = document.createElement('div'); g.id = 'glow'; g.setAttribute('aria-hidden', 'true'); document.body.prepend(g); }
    const p = it ? FMZ.picture(it) : {}, set = u => { g.style.backgroundImage = u ? `url("${u}")` : 'none'; };
    if (p.src) set(p.src.replace('/w780/', '/w300/')); else if (p.fid) FMZ.fileURL(p.fid).then(set).catch(() => { }); else set('');
  };

  /** Title shown on top of a picture: the official logo if there is one, otherwise big letters */
  FMZ.titleArt = function (it, cls) {
    if (it.lg) return `<img class="${cls || 'logo'}" src="${FMZ.esc(FMZ.tmdbImg(it.lg, 'w500'))}" alt="${FMZ.esc(it.t)}" loading="lazy">`;
    return `<span class="${cls ? cls + '-text' : 'logo-text'}">${FMZ.esc(it.t || '')}</span>`;
  };

  /** Turns a Dropbox share link into a direct stream link. Other links pass through. */
  FMZ.directLink = function (u) {
    if (!u) return '';
    try {
      const x = new URL(u);
      if (/(^|\.)dropbox\.com$/i.test(x.hostname) && !/dropboxusercontent/i.test(x.hostname)) {
        x.hostname = 'dl.dropboxusercontent.com';
        x.searchParams.delete('dl'); x.searchParams.delete('raw');
      }
      return x.toString();
    } catch (e) { return u; }
  };

  FMZ.fmtTime = function (t) {
    if (!isFinite(t) || t < 0) t = 0;
    t = Math.floor(t);
    const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
  };
  FMZ.fmtRuntime = min => !min ? '' : (min >= 60 ? Math.floor(min / 60) + 'h ' + String(min % 60).padStart(2, '0') + 'm' : min + ' min');
  FMZ.fmtLeft = p => { const s = Math.max(0, p.d - p.t), m = Math.round(s / 60); return m >= 60 ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm left' : m + ' min left'; };
  FMZ.isNew = it => it.add && Date.now() - it.add < 7 * 86400000;

  /* ---- watch history (kept on this device) ---- */
  const LSget = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
  const LSset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } };
  FMZ.getProgress = id => LSget('fmz-progress', {})[id] || null;
  FMZ.isWatched = id => !!LSget('fmz-watched', {})[id];
  FMZ.setProgress = function (id, t, d) {
    const all = LSget('fmz-progress', {});
    if (d && t > d - Math.min(90, d * 0.05)) {            // finished
      delete all[id];
      const w = LSget('fmz-watched', {}); w[id] = now(); LSset('fmz-watched', w);
    } else if (!d || t < 15) delete all[id];
    else all[id] = { t: Math.round(t), d: Math.round(d), at: now() };
    LSset('fmz-progress', all);
    changedHere(false);
  };
  FMZ.setSeriesLast = (sid, epId) => { const a = LSget('fmz-series', {}); a[sid] = { ep: epId, at: now() }; LSset('fmz-series', a); changedHere(false); };
  FMZ.getSeriesLast = sid => LSget('fmz-series', {})[sid] || null;

  /** The episode to play next for a series: the one in progress, else the next unwatched one */
  FMZ.seriesTarget = function (s) {
    const last = FMZ.getSeriesLast(s.id);
    if (last) {
      const i = s.eps.findIndex(e => e.id === last.ep);
      if (i >= 0) {
        if (FMZ.getProgress(s.eps[i].id)) return { ep: s.eps[i], resume: true, at: last.at };
        if (!FMZ.isWatched(s.eps[i].id)) return { ep: s.eps[i], resume: false, at: last.at, upNext: true };
        const next = s.eps.slice(i + 1).find(e => !FMZ.isWatched(e.id)) || s.eps[i + 1];
        if (next) return { ep: next, resume: false, at: last.at, upNext: true };
        return { ep: s.eps[0], resume: false, at: last.at, done: true };
      }
    }
    return { ep: s.eps.find(e => !FMZ.isWatched(e.id)) || s.eps[0], resume: false };
  };

  /** Everything in progress, newest first */
  FMZ.continueList = function (cat) {
    const out = [];
    cat.movies.forEach(m => { const p = FMZ.getProgress(m.id); if (p) out.push({ kind: 'movie', it: m, p, at: p.at }); });
    cat.series.forEach(s => {
      const t = FMZ.seriesTarget(s);
      if (t.at && !t.done) out.push({ kind: 'series', it: s, ep: t.ep, p: FMZ.getProgress(t.ep.id), at: t.at, upNext: t.upNext });
    });
    return out.sort((a, b) => b.at - a.at);
  };

  /** "Episode 4" or, for one video holding several episodes, "Episodes 61–68" */
  FMZ.epLabel = e => e.n2 ? `Episodes ${e.n}–${e.n2}` : `Episode ${e.n}`;
  FMZ.epShort = e => e.n2 ? `E${e.n}–${e.n2}` : `E${e.n}`;
  FMZ.epCount = s => s.eps.reduce((n, e) => n + (e.n2 ? e.n2 - e.n + 1 : 1), 0);
  FMZ.watchUrl = id => 'watch.html?v=' + encodeURIComponent(id);
  FMZ.seriesUrl = id => 'index.html#s/' + encodeURIComponent(id);
  FMZ.hue = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
  const PLAY = '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l13-7.5z"/></svg>';
  FMZ.PLAY_SVG = PLAY;

  /** Top menu: Home · Movies · Web Series · জলসার নাটক */
  FMZ.renderNav = function (cat, active) {
    const nav = document.getElementById('nav');
    if (!nav) return;
    const ICON = {
      home: '<path d="M4 11l8-7 8 7v9h-5.5v-6h-5v6H4z"/>',
      movies: '<path d="M3.5 10h17v10h-17zM3.5 10l-.6-3.3 16.4-3 .6 3.2zM8 5.8l2 3.4M13 4.9l2 3.4"/>',
      series: '<path d="M3.5 7.5h17v12h-17zM8 3.5l4 4 4-4"/>',
      jolsa: '<path d="M4 4.5h16v8a8 8 0 0 1-16 0zM8.5 9.5h.1M15.4 9.5h.1M8.5 14c2 2 5 2 7 0"/>'
    };
    const items = [['home', 'index.html', 'Home'], ['movies', 'index.html#movies', 'Movies'], ['series', 'index.html#series', 'Web series']];
    if (cat && cat.jolsa) items.push(['jolsa', 'index.html#jolsa', 'জলসার নাটক']);
    nav.innerHTML = items.map(([k, href, label]) => `<a href="${href}" data-k="${k}"${k === active ? ' class="active" aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg><span>${label}</span></a>`).join('');
  };

  /* ---- TV remote / keyboard arrow navigation ---- */
  const FOCUSABLE = 'a[href],button:not([disabled]),input:not([type=hidden]),select,textarea,[tabindex]:not([tabindex="-1"])';
  FMZ.focusables = function (scope, exclude) {
    return [...(scope || document).querySelectorAll(FOCUSABLE)].filter(el => {
      if (exclude && exclude.contains(el) && exclude !== el) return false;
      if (el.closest('[hidden]')) return false;
      // Hidden player controls are skipped by page-wide navigation (the player handles them itself)
      if ((!scope || scope === document) && el.closest('[data-nav-skip]')) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
    });
  };

  /** Moves focus to the nearest element in a direction. Returns true if it moved. */
  FMZ.moveFocus = function (dir, scope, exclude) {
    const list = FMZ.focusables(scope, exclude);
    const cur = document.activeElement;
    if (!cur || cur === document.body || !list.includes(cur)) {
      if (!list.length) return false;
      list[0].focus(); list[0].scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return true;
    }
    const a = cur.getBoundingClientRect();
    const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    let best = null, bestScore = Infinity;
    for (const el of list) {
      if (el === cur) continue;
      const b = el.getBoundingClientRect();
      const bx = b.left + b.width / 2, by = b.top + b.height / 2;
      let main, cross;
      if (dir === 'right') { if (b.left < a.right - 2 && bx <= ax + 2) continue; main = bx - ax; cross = by - ay; }
      else if (dir === 'left') { if (b.right > a.left + 2 && bx >= ax - 2) continue; main = ax - bx; cross = by - ay; }
      else if (dir === 'down') { if (b.top < a.bottom - 2 && by <= ay + 2) continue; main = by - ay; cross = bx - ax; }
      else { if (b.bottom > a.top + 2 && by >= ay - 2) continue; main = ay - by; cross = bx - ax; }
      if (main <= 0) continue;
      // Prefer things on the same row (left/right) or the same column (up/down)
      const overlap = dir === 'left' || dir === 'right'
        ? Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0
        : Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0;
      const score = overlap ? main : main + Math.abs(cross) * 2.2 + 5000;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (!best) return false;
    best.focus({ preventScroll: true });
    best.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    return true;
  };

  FMZ.keyDir = function (e) {
    const k = e.key, c = e.keyCode;
    if (k === 'ArrowLeft' || c === 37) return 'left';
    if (k === 'ArrowRight' || c === 39) return 'right';
    if (k === 'ArrowUp' || c === 38) return 'up';
    if (k === 'ArrowDown' || c === 40) return 'down';
    return null;
  };
  FMZ.isBackKey = e => ['GoBack', 'BrowserBack', 'XF86Back', 'Escape'].includes(e.key) || e.keyCode === 10009 || e.keyCode === 461 ||
    (FMZ.isTV && (e.key === 'Backspace' || e.keyCode === 8));

  document.addEventListener('keydown', function (e) {
    if (e.defaultPrevented) return;
    const t = e.target;
    if (t && t.matches && t.matches('input[type=text],input[type=password],input[type=url],input[type=search],textarea,select,[contenteditable]')) return;
    const dir = FMZ.keyDir(e);
    if (dir) {
      if (t && t.matches && t.matches('input[type=range]') && (dir === 'left' || dir === 'right')) return;
      if (FMZ.moveFocus(dir)) e.preventDefault();
      return;
    }
    if (FMZ.isBackKey(e) && document.body.dataset.page === 'watch' && (e.key !== 'Escape' || FMZ.isTV)) {
      e.preventDefault();
      location.href = document.body.dataset.back || 'index.html';
    }
  });
})();
