/* Faruk's Movie Zone — browsing: Home, Movies, Web Series, a series page, জলসার নাটক */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const app = $('#app');
  const E = FMZ.esc;
  let cat = null;

  const curtain = document.getElementById('curtain');
  let seen = false; try { seen = !!sessionStorage.getItem('fmz-open'); } catch (e) { }
  if (seen && curtain) curtain.remove();
  /** The curtain opens once per visit, when the list is ready */
  function openCurtain() {
    if (!curtain || !curtain.isConnected) return;
    try { sessionStorage.setItem('fmz-open', '1'); } catch (e) { }
    curtain.classList.add('open');
    setTimeout(() => curtain.remove(), 1500);
  }

  init();

  async function init() {
    try { cat = await FMZ.loadCatalog(); }
    catch (e) {
      if (curtain) curtain.remove();
      app.innerHTML = `<div class="empty"><h2>Could not open the movie list</h2><p>${E(e.message)}</p><p>Check the internet connection and refresh the page.</p></div>`;
      return;
    }
    window.addEventListener('hashchange', route);
    document.addEventListener('keydown', onBack);
    route();
    openCurtain();
    FMZ.watchChanges(refresh);
    FMZ.onRemoteProgress(() => { if (document.body.dataset.route !== 'jolsa') refresh(cat); });
    if (FMZ.welcome) toast('Welcome, ' + FMZ.welcome + '!');
  }

  function route() {
    const h = decodeURIComponent(location.hash.slice(1));
    let active = 'home';
    window.scrollTo(0, 0);
    clearInterval(turn);
    FMZ.glow(null);
    if (h === 'movies') { active = 'movies'; gridPage('Movies', cat.movies.map(m => tile(m))); }
    else if (h === 'series') { active = 'series'; gridPage('Web series', cat.series.map(s => tile(s))); }
    else if (h.startsWith('s/')) { active = 'series'; seriesPage(cat.series.find(s => s.id === h.slice(2))); }
    else if (h === 'jolsa' && cat.jolsa) { active = 'jolsa'; jolsaPage(); }
    else home();
    FMZ.renderNav(cat, active);
    document.body.dataset.route = active;
    FMZ.fillImages(app);
    focusFirst();
  }

  /** The list changed in Dropbox: update the open page without disturbing what is playing */
  function refresh(next) {
    cat = next;
    if (document.body.dataset.route === 'jolsa' && cat.jolsa && updateLinks) { updateLinks(); FMZ.renderNav(cat, 'jolsa'); return; }
    const y = window.scrollY, f = document.activeElement, href = f && f.getAttribute && f.getAttribute('href');
    route();
    window.scrollTo(0, y);
    if (href) { const el = [...document.querySelectorAll('a[href]')].find(a => a.getAttribute('href') === href); if (el) el.focus({ preventScroll: true }); }
  }

  function onBack(e) {
    if (!FMZ.isBackKey(e) || e.defaultPrevented) return;
    if (document.fullscreenElement) return;
    if (location.hash && location.hash !== '#') { e.preventDefault(); history.length > 1 ? history.back() : (location.hash = ''); }
  }

  function focusFirst() {
    if (!FMZ.isTV && !matchMedia('(hover:none)').matches && document.activeElement && document.activeElement !== document.body) return;
    const el = app.querySelector('[data-autofocus]') || app.querySelector('a.tile, a.btn, button');
    if (el && FMZ.isTV) el.focus({ preventScroll: true });
  }

  /* ---------------- pieces ---------------- */
  const subsChip = it => {
    const has = it.subs || (it.eps && it.eps.some(e => e.subs));
    return has ? '<span class="chip gold">বাংলা সাবটাইটেল</span>' : '';
  };
  function metaLine(it) {
    const bits = [];
    if (it.y) bits.push(`<span>${E(it.y)}</span>`);
    if (it.eps && FMZ.season(it)) bits.push(`<span>${FMZ.season(it)}</span>`);
    if (it.eps) { const c = FMZ.epCount(it); bits.push(`<span>${c} episode${c > 1 ? 's' : ''}</span>`); }
    else if (it.rt) bits.push(`<span>${FMZ.fmtRuntime(it.rt)}</span>`);
    if (it.g && it.g.length) bits.push(`<span>${E(it.g.join(' · '))}</span>`);
    return `<div class="meta-line">${bits.join('<i>•</i>')}${subsChip(it)}</div>`;
  }

  /** A landscape card: picture + title on it + progress */
  function tile(it, opt = {}) {
    const isSeries = !!it.eps;
    let href, sub = '', p = null, badge = '';
    if (isSeries) {
      const t = opt.ep ? { ep: opt.ep } : null;
      href = opt.ep ? FMZ.watchUrl(opt.ep.id) : FMZ.seriesUrl(it.id);
      if (opt.ep) { p = opt.p; sub = (FMZ.season(it) ? FMZ.season(it) + ' · ' : '') + FMZ.epLabel(opt.ep) + (p ? ' · ' + FMZ.fmtLeft(p) : opt.upNext ? ' · Up next' : ''); }
      else { const c = FMZ.epCount(it); sub = `${c} episode${c > 1 ? 's' : ''}`; }
      const newest = Math.max(...it.eps.map(e => e.add || 0));
      if (Date.now() - newest < 7 * 864e5) badge = it.eps.some(e => Date.now() - e.add > 7 * 864e5) ? 'New episodes' : 'New';
      if (t && opt.ep) badge = '';
    } else {
      href = FMZ.watchUrl(it.id);
      p = FMZ.getProgress(it.id);
      sub = p ? FMZ.fmtLeft(p) : [it.y, FMZ.fmtRuntime(it.rt)].filter(Boolean).join(' · ');
      if (!opt.continue && FMZ.isNew(it)) badge = 'New';
    }
    const pct = p && p.d ? Math.min(100, p.t / p.d * 100) : 0;
    return `<a class="tile" href="${href}" data-id="${it.id}">
      <div class="tile-img">${FMZ.imgTag(it, false, 'tile-pic')}<span class="tile-shade"></span>
        ${badge ? `<span class="badge">${badge}</span>` : ''}
        ${opt.ep ? `<span class="ep-tag">${FMZ.epShort(opt.ep)}</span>` : isSeries && FMZ.season(it) ? `<span class="ep-tag">${FMZ.season(it)}</span>` : ''}
        <div class="tile-title">${FMZ.titleArt(it, 'tile-logo')}</div>
        ${pct ? `<span class="bar"><i style="width:${pct}%"></i></span>` : ''}
      </div>
      <div class="tile-sub">${E(sub)}&nbsp;</div>
    </a>`;
  }

  function row(title, tiles) {
    if (!tiles.length) return '';
    return `<section class="row"><h2 class="row-title">${E(title)}</h2><div class="tiles">${tiles.join('')}</div></section>`;
  }

  /* ---------------- Home ---------------- */
  function home() {
    const all = cat.movies.concat(cat.series);
    if (!all.length && !cat.jolsa) { app.innerHTML = '<div class="empty"><h2>No movies yet</h2><p>Add a movie to the Dropbox folder and it will appear here.</p></div>'; return; }
    const cont = FMZ.continueList(cat);
    const heroItem = all.slice().sort((a, b) => (b.add || 0) - (a.add || 0))[0];
    const newest = all.slice().sort((a, b) => (b.add || 0) - (a.add || 0)).slice(0, 6);
    let h = heroItem ? hero(heroItem, newest) : '';
    h += row('Continue watching', cont.map(c => c.kind === 'series' ? tile(c.it, { ep: c.ep, p: c.p, upNext: c.upNext, continue: true }) : tile(c.it, { continue: true })));
    h += row('Movies', sortNew(cat.movies).map(m => tile(m)));
    h += row('Web series', sortNew(cat.series).map(s => tile(s)));
    if (cat.jolsa) h += `<section class="row"><h2 class="row-title">জলসার নাটক</h2><div class="tiles">
      <a class="tile" href="#jolsa"><div class="tile-img"><div class="tile-pic noart jolsa-art"></div><span class="tile-shade"></span>
      <div class="tile-title"><span class="tile-logo-text bn">${E(cat.jolsa.title)}</span></div></div>
      <div class="tile-sub">${cat.jolsa.links.length} videos</div></a></div></section>`;
    app.innerHTML = h;
    FMZ.glow(heroItem);
    if (FMZ.isTV) stage(); else startTurning();
  }

  /** TV: the big picture on top always shows the title the remote is on */
  let staged = false;
  function stage() {
    if (staged) return;
    staged = true;
    let timer = 0;
    app.addEventListener('focusin', e => {
      const t = e.target.closest && e.target.closest('.row .tile[data-id]');
      clearTimeout(timer);
      if (!t || document.body.dataset.route !== 'home') return;
      timer = setTimeout(() => {
        if (document.activeElement === t) showHero(titleById(t.dataset.id));
      }, 180);
    });
  }
  const sortNew = list => list.slice().sort((a, b) => (b.add || 0) - (a.add || 0));

  function hero(it, picks) {
    const isSeries = !!it.eps;
    let play, playLabel, second = '', p = null;
    if (isSeries) {
      const t = FMZ.seriesTarget(it);
      play = FMZ.watchUrl(t.ep.id);
      p = t.resume ? FMZ.getProgress(t.ep.id) : null;
      playLabel = (t.resume ? 'Resume' : t.upNext ? 'Play' : 'Play') + ' ' + FMZ.epLabel(t.ep);
      second = `<a class="btn ghost" href="${FMZ.seriesUrl(it.id)}">☰&nbsp; Episodes</a>`;
    } else {
      play = FMZ.watchUrl(it.id);
      p = FMZ.getProgress(it.id);
      playLabel = p ? 'Resume' : 'Play';
      if (p) second = `<a class="btn ghost" href="${play}&t=0">↺&nbsp; Start over</a>`;
    }
    const kicker = (FMZ.isNew(it) || (isSeries && it.eps.some(FMZ.isNew)) ? 'New ' : '') + (isSeries ? 'web series' : 'movie');
    const kick = kicker[0].toUpperCase() + kicker.slice(1);
    return `<section class="hero" data-id="${it.id}">
      <div class="hero-bg">${FMZ.imgTag(it, true, 'hero-pic')}</div>
      <div class="hero-in">
        <div class="kicker">${kick}</div>
        <h1 class="hero-title">${FMZ.titleArt(it, 'hero-logo')}</h1>
        ${metaLine(it)}
        ${it.o ? `<p class="hero-text">${E(it.o)}</p>` : ''}
        <div class="hero-btns"><a class="btn primary big" href="${play}" data-autofocus>${FMZ.PLAY_SVG}<span>${playLabel}</span></a>${second}</div>
        ${p ? `<div class="hero-prog"><span class="bar"><i style="width:${Math.min(100, p.t / p.d * 100)}%"></i></span><small>${FMZ.fmtLeft(p)}</small></div>` : ''}
      </div>
      ${picks && picks.length > 1 ? `<div class="picks" aria-label="New on the site">${picks.map(x =>
        `<button type="button" class="pick${x.id === it.id ? ' on' : ''}" data-pick="${x.id}" aria-label="${E(x.t)}">${FMZ.imgTag(x, false, 'pick-pic')}<i></i></button>`).join('')}</div>` : ''}
    </section>`;
  }

  const titleById = id => cat.movies.concat(cat.series).find(x => x.id === id);
  /** Shows another title in the big picture: the new picture fades in over the old one */
  function showHero(it) {
    const h = app.querySelector('.hero');
    if (!h || !it || h.dataset.id === it.id) return;
    const box = document.createElement('div');
    box.innerHTML = hero(it);
    const bg = box.querySelector('.hero-bg'), text = box.querySelector('.hero-in');
    h.dataset.id = it.id;
    const olds = [...h.querySelectorAll('.hero-bg')];
    bg.classList.add('fade');
    olds[olds.length - 1].after(bg);
    setTimeout(() => olds.forEach(o => o.remove()), 900);
    text.classList.add('fade');
    h.querySelector('.hero-in').replaceWith(text);
    h.querySelectorAll('.pick').forEach(b => b.classList.toggle('on', b.dataset.pick === it.id));
    FMZ.fillImages(h);
    FMZ.glow(it);
  }
  /** Phone and PC: the big picture walks through the newest titles; it waits while you read, hover or scroll */
  let turn = 0;
  function startTurning() {
    clearInterval(turn);
    if (FMZ.isTV || matchMedia('(prefers-reduced-motion:reduce)').matches) return;
    turn = setInterval(() => {
      const h = app.querySelector('.hero'), picks = h ? [...h.querySelectorAll('.pick')] : [];
      if (picks.length < 2 || document.hidden || document.documentElement.classList.contains('locked') || window.scrollY > h.offsetHeight * .5 || h.matches(':hover') && !matchMedia('(hover:none)').matches || h.contains(document.activeElement)) return;
      const i = picks.findIndex(b => b.classList.contains('on'));
      showHero(titleById(picks[(i + 1) % picks.length].dataset.pick));
    }, 8000);
  }
  app.addEventListener('click', e => {
    const b = e.target.closest('[data-pick]');
    if (b) { showHero(titleById(b.dataset.pick)); startTurning(); }
  });

  /* ---------------- Movies / Web Series ---------------- */
  function gridPage(title, tiles) {
    app.innerHTML = `<section class="page"><h1 class="page-title">${E(title)}</h1>
      ${tiles.length ? `<div class="tile-grid">${tiles.join('')}</div>` : '<p class="empty">Nothing here yet.</p>'}</section>`;
  }

  /* ---------------- One web series ---------------- */
  function seriesPage(s) {
    if (!s) { app.innerHTML = '<p class="empty">This series is not available any more.</p>'; return; }
    FMZ.glow(s);
    document.title = FMZ.seriesName(s) + " · Faruk's Movie Zone";
    const t = FMZ.seriesTarget(s);
    const p = t.resume ? FMZ.getProgress(t.ep.id) : null;
    const label = (t.resume ? 'Resume' : 'Play') + ' ' + FMZ.epLabel(t.ep);
    const eps = s.eps.map(e => {
      const ep = FMZ.getProgress(e.id), watched = FMZ.isWatched(e.id);
      const pct = ep && ep.d ? Math.min(100, ep.t / ep.d * 100) : 0;
      const desc = ep ? FMZ.fmtLeft(ep) + (e.subs ? ' · বাংলা সাবটাইটেল' : '') : (e.o || (e.subs ? 'বাংলা সাবটাইটেল' : ''));
      return `<a class="ep${e.id === t.ep.id ? ' current' : ''}" href="${FMZ.watchUrl(e.id)}">
        <span class="ep-n${e.n2 ? ' range' : ''}">${e.n2 ? e.n + '<br>–' + e.n2 : e.n}</span>
        <div class="ep-img">${FMZ.imgTag(e, false, 'ep-pic')}<span class="play-dot">${FMZ.PLAY_SVG}</span>${pct ? `<span class="bar"><i style="width:${pct}%"></i></span>` : ''}</div>
        <div class="ep-txt"><h3>${FMZ.epLabel(e)}${e.t ? ' · ' + E(e.t) : ''}</h3><p>${E(desc)}</p></div>
        <span class="ep-st${watched ? ' ok' : ''}">${watched ? '✓ Watched' : e.rt ? e.rt + ' min' : ''}</span>
      </a>`;
    }).join('');
    app.innerHTML = `<section class="hero series-hero">
        <div class="hero-bg">${FMZ.imgTag(s, true, 'hero-pic')}</div>
        <div class="hero-in">
          <div class="kicker">Web series</div>
          <h1 class="hero-title">${FMZ.titleArt(s, 'hero-logo')}</h1>
          ${metaLine(s)}
          ${s.o ? `<p class="hero-text">${E(s.o)}</p>` : ''}
          <div class="hero-btns"><a class="btn primary big" href="${FMZ.watchUrl(t.ep.id)}" data-autofocus>${FMZ.PLAY_SVG}<span>${label}</span></a>
            ${t.ep !== s.eps[0] ? `<a class="btn ghost" href="${FMZ.watchUrl(s.eps[0].id)}&t=0">↺&nbsp; Start from the beginning</a>` : ''}</div>
          ${p ? `<div class="hero-prog"><span class="bar"><i style="width:${Math.min(100, p.t / p.d * 100)}%"></i></span><small>${FMZ.fmtLeft(p)}</small></div>` : ''}
        </div>
      </section>
      <section class="page eps-page"><h2 class="row-title">Episodes</h2><div class="eps">${eps}</div></section>`;
  }

  /* ---------------- জলসার নাটক ---------------- */
  let updateLinks = null;
  function jolsaPage() {
    const LSkey = 'fmz-ep:jolsa';
    let links = [], url = null;
    let saved = 0; try { saved = +localStorage.getItem(LSkey) || 0; } catch (e) { }
    app.innerHTML = `<section class="page jolsa">
      <h1 class="page-title bn" id="natokTitle"></h1>
      <div class="links" id="links"></div>
      <h2 class="frame-now bn" id="frameNow"></h2>
      <div class="frame-box" id="frameBox">
        <div class="player frame-player" id="framePlayer"><iframe id="frame" title="Video" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="no-referrer"></iframe></div>
        <div class="frame-tools"><button class="btn" type="button" id="frameFS">Full screen</button>
          <a class="btn" id="frameOpen" href="#" target="_blank" rel="noopener noreferrer">Open in new tab</a></div>
      </div></section>`;
    const frame = $('#frame'), fp = $('#framePlayer'), box = $('#links');
    const mark = () => box.querySelectorAll('.link-btn').forEach((b, k) => b.classList.toggle('active', links[k].url === url));
    function play(i) {
      const l = links[i]; if (!l) return;
      if (url !== l.url) { url = l.url; frame.src = url; }
      $('#frameOpen').href = l.url;
      $('#frameNow').textContent = l.title || '';
      mark();
      try { localStorage.setItem(LSkey, i); } catch (e) { }
    }
    /** Draws the buttons again; a video that is still in the list keeps playing */
    updateLinks = function () {
      const at = document.activeElement && box.contains(document.activeElement) ? +document.activeElement.dataset.i : -1;
      links = cat.jolsa.links || [];
      $('#natokTitle').textContent = cat.jolsa.title;
      box.innerHTML = links.map((l, i) =>
        `<button class="link-btn" type="button" data-i="${i}"><span class="play">${FMZ.PLAY_SVG}</span><span>${E(l.title || 'Video ' + (i + 1))}</span></button>`).join('');
      $('#frameBox').hidden = !links.length;
      if (!links.length) { url = null; frame.removeAttribute('src'); $('#frameNow').textContent = ''; return; }
      const now = links.findIndex(l => l.url === url);
      play(now >= 0 ? now : saved < links.length ? saved : 0);
      if (at >= 0) { const b = box.children[Math.min(at, links.length - 1)]; if (b) b.focus({ preventScroll: true }); }
    };
    box.addEventListener('click', e => { const b = e.target.closest('.link-btn'); if (b) { saved = +b.dataset.i; play(saved); } });
    $('#frameFS').onclick = () => { if (fp.requestFullscreen) fp.requestFullscreen().catch(() => { }); else if (fp.webkitRequestFullscreen) fp.webkitRequestFullscreen(); };
    updateLinks();
    const act = box.querySelector('.link-btn.active'); if (act) act.setAttribute('data-autofocus', '');
  }

  function toast(text) {
    const t = $('#pageToast');
    t.textContent = text; t.hidden = false;
    requestAnimationFrame(() => t.classList.add('show'));
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => { t.hidden = true; }, 400); }, 2600);
  }
})();
