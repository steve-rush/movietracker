/* Movie Tracker UI: storage, routing, forms, list, stats. */
(function () {
  'use strict';

  const { el, hbars, columns, heatmap, bindTooltips } = window.Charts;
  const M = window.Movies;
  const THEME_KEY = 'movietracker.theme';
  const ui = { sort: { key: 'date', desc: true }, statsYear: '', rating: 0, needsMatch: false, detailId: '' };

  // Read-through view of the store, so the rest of the code can keep saying state.movies.
  const state = {
    get movies() { return Store.movies; },
    get settings() { return Store.settings; }
  };

  async function attempt(fn, okMsg) {
    try {
      await fn();
      if (okMsg) toast(okMsg);
      return true;
    } catch (e) {
      toast(e.message || 'Something went wrong.');
      return false;
    }
  }

  /* ---------- helpers ---------- */
  const $ = (sel) => document.querySelector(sel);
  const today = () => {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  const money = (n) => '\u00a3' + Number(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const plural = (n, word, pl) => n + ' ' + (n === 1 ? word : (pl || word + 's'));

  function niceDate(iso, opts) {
    if (!iso) return '';
    const d = new Date(iso + 'T00:00:00');
    return d.toLocaleDateString('en-GB', Object.assign({ day: 'numeric', month: 'short', year: 'numeric' }, opts));
  }

  function niceMonth(ym) {
    const [y, m] = ym.split('-');
    return M.MONTHS[Number(m) - 1] + ' ' + y;
  }

  function stars(n) {
    return n ? '\u2605'.repeat(n) + '\u2606'.repeat(5 - n) : '';
  }

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
  }

  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  /* In-page replacement for confirm(), which Claude artifacts block. */
  function ask(message, okLabel, danger) {
    return new Promise(resolve => {
      const modal = $('#modal'), ok = $('#modalOk'), cancel = $('#modalCancel');
      $('#modalText').textContent = message;
      $('#modalProgress').hidden = true;
      $('#modalActions').hidden = false;
      ok.textContent = okLabel || 'OK';
      ok.className = danger ? 'danger primary' : 'primary';
      modal.hidden = false;
      ok.focus();
      const done = (v) => {
        modal.hidden = true;
        ok.onclick = cancel.onclick = modal.onkeydown = null;
        resolve(v);
      };
      ok.onclick = () => done(true);
      cancel.onclick = () => done(false);
      modal.onkeydown = (e) => { if (e.key === 'Escape') done(false); };
    });
  }

  /* Progress dialog for long saves. */
  function progressDialog(message) {
    const modal = $('#modal');
    $('#modalText').textContent = message;
    $('#modalProgress').hidden = false;
    $('#modalActions').hidden = true;
    $('#modalBar').style.width = '0';
    modal.hidden = false;
    return {
      update(n, total, label) {
        $('#modalText').textContent = (label || message) + ' … ' + n + ' of ' + total;
        $('#modalBar').style.width = Math.round((n / total) * 100) + '%';
      },
      close() { modal.hidden = true; }
    };
  }

  /* ---------- theme ---------- */
  function applyTheme(theme) {
    if (theme) document.documentElement.setAttribute('data-theme', theme);
    else document.documentElement.removeAttribute('data-theme');
  }
  try { applyTheme(localStorage.getItem(THEME_KEY)); } catch (e) { /* storage blocked */ }
  $('#themeToggle').addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme') ||
      (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const next = current === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* storage blocked */ }
    applyTheme(next);
  });

  /* ---------- routing ---------- */
  const TABS = ['stats', 'films', 'log', 'data'];
  function route() {
    let tab = location.hash.slice(1);
    if (!TABS.includes(tab) || (Store.readOnly && (tab === 'log' || tab === 'data'))) {
      tab = Store.readOnly || state.movies.length ? 'stats' : 'data';
    }
    $('#loading').hidden = Store.ready;
    if (!Store.ready) { TABS.forEach(t => { $('#view-' + t).hidden = true; }); return; }
    TABS.forEach(t => {
      $('#view-' + t).hidden = t !== tab;
      const link = document.querySelector('[data-tab="' + t + '"]');
      if (t === tab) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
    });
    if (tab === 'log') renderLog();
    if (tab === 'films') renderFilms();
    if (tab === 'stats') renderStats();
    if (tab === 'data') renderData();
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);

  function currentTab() {
    return TABS.find(t => !$('#view-' + t).hidden);
  }

  /* Data changed (here, on another device, or by Claude): redraw the open view in place. */
  function refresh(what) {
    renderBanner();
    if (!$('#loading').hidden || !currentTab()) { route(); return; }
    const tab = currentTab();
    if (tab === 'log') renderLog();
    if (tab === 'films') renderFilms();
    if (tab === 'stats') renderStats();
    if (tab === 'data') { if (what === 'settings') fillSettings(); renderStorageInfo(); }
    if (what === 'movies' && ui.detailId && !$('#detail').hidden) showDetail(ui.detailId, true);
  }

  function renderBanner() {
    const b = $('#modeBanner');
    document.body.classList.toggle('read-only', Store.readOnly);
    $('#themeToggle').hidden = Store.mode === 'claude'; // Claude's own theme setting applies there
    let text = '', warn = false;
    if (Store.mode === 'claude') {
      if (Store.error) { text = 'Your saved films can’t be reached (' + Store.error + '). Reload to try again.'; warn = true; }
      else if (Store.stale && Store.ready) { text = 'Still connecting to your saved films — what you see may be out of date.'; warn = true; }
      else if (Store.readOnly) text = 'Viewing only: you can’t change these films.';
    } else if (Store.mode === 'published') {
      text = 'Read-only snapshot' + (Store.publishedAt ? ', updated ' + niceDate(Store.publishedAt.slice(0, 10)) : '') + '.';
    } else if (Store.mode === 'local') {
      text = 'Saved in this browser only. Open the Claude artifact to keep films in your Claude account.';
    }
    b.textContent = text;
    b.classList.toggle('warn', warn);
    b.hidden = !text;
  }

  /* ---------- log form ---------- */
  const form = $('#movieForm');

  M.FORMATS.forEach(f => $('#formatSelect').appendChild(el('option', { value: f, text: f })));

  const starBox = $('#stars');
  for (let i = 1; i <= 5; i++) {
    starBox.appendChild(el('button', {
      type: 'button', class: 'star', 'data-value': i, role: 'radio', 'aria-label': plural(i, 'star'), text: '\u2605'
    }));
  }
  starBox.addEventListener('click', e => {
    const b = e.target.closest('.star');
    if (!b) return;
    const v = Number(b.dataset.value);
    setRating(ui.rating === v ? 0 : v);
  });
  function setRating(v) {
    ui.rating = v;
    starBox.querySelectorAll('.star').forEach(b => {
      const on = Number(b.dataset.value) <= v;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(Number(b.dataset.value) === v));
    });
  }

  /* ---------- screen drop-down ---------- */
  const OTHER = '__other__';
  const screenSelect = $('#screenSelect');
  const screenOther = $('#screenOther');

  // "Screen 2" before "Screen 10", then named screens (IMAX, 4DX, Studio B...) alphabetically.
  function screenOrder(a, b) {
    const na = a.match(/^Screen (\d+)$/), nb = b.match(/^Screen (\d+)$/);
    if (na && nb) return Number(na[1]) - Number(nb[1]);
    if (na) return -1;
    if (nb) return 1;
    return a.localeCompare(b);
  }

  function knownScreens() {
    return Array.from(new Set(state.movies.map(m => m.screen).filter(Boolean))).sort(screenOrder);
  }

  // Rebuild the options from the films, keeping the current choice (and any extra value given).
  function fillScreenSelect(extra) {
    const current = screenSelect.value;
    const screens = knownScreens();
    [current, extra].forEach(v => { if (v && v !== OTHER && !screens.includes(v)) screens.push(v); });
    screens.sort(screenOrder);
    clear(screenSelect);
    screenSelect.appendChild(el('option', { value: '', text: 'Not recorded' }));
    screens.forEach(v => screenSelect.appendChild(el('option', { value: v, text: v })));
    screenSelect.appendChild(el('option', { value: OTHER, text: 'Other\u2026' }));
    screenSelect.value = current || '';
  }

  function setScreen(value) {
    fillScreenSelect(value);
    screenSelect.value = value || '';
    screenOther.hidden = true;
    screenOther.required = false;
    screenOther.value = '';
  }

  function getScreen() {
    return screenSelect.value === OTHER ? screenOther.value : screenSelect.value;
  }

  screenSelect.addEventListener('change', () => {
    const other = screenSelect.value === OTHER;
    screenOther.hidden = !other;
    screenOther.required = other;
    if (other) screenOther.focus();
  });

  // Picking IMAX / 4DX / ScreenX fills the screen in for you.
  $('#formatSelect').addEventListener('change', e => {
    const map = { 'IMAX': 'IMAX', 'IMAX 3D': 'IMAX', '4DX': '4DX', 'ScreenX': 'ScreenX', 'SuperScreen': 'SuperScreen' };
    if (map[e.target.value] && !getScreen()) setScreen(map[e.target.value]);
  });

  function resetForm() {
    form.reset();
    form.elements.id.value = '';
    form.elements.date.value = today();
    form.elements.format.value = 'Standard';
    setScreen('');
    setRating(0);
    $('#formTitle').textContent = 'Log a film';
    $('#formHint').textContent = 'Record the ticket as soon as you\u2019ve booked or seen it.';
    $('#saveBtn').textContent = 'Save film';
    $('#cancelEdit').hidden = true;
    $('#deleteBtn').hidden = true;
  }

  function editMovie(id) {
    const m = state.movies.find(x => x.id === id);
    if (!m) return;
    location.hash = '#log';
    setTimeout(() => {
      form.elements.id.value = m.id;
      form.elements.title.value = m.title;
      form.elements.date.value = m.date;
      form.elements.time.value = m.time || '';
      form.elements.format.value = M.FORMATS.includes(m.format) ? m.format : 'Standard';
      setScreen(m.screen);
      form.elements.seat.value = m.seat;
      form.elements.notes.value = m.notes || '';
      form.elements.imdb.value = m.imdb ? 'https://www.imdb.com/title/' + m.imdb + '/' : '';
      setRating(m.rating || 0);
      $('#formTitle').textContent = 'Edit film';
      $('#formHint').textContent = 'Logged for ' + niceDate(m.date, { weekday: 'long' }) + '.';
      $('#saveBtn').textContent = 'Save changes';
      $('#cancelEdit').hidden = false;
      $('#deleteBtn').hidden = false;
      form.elements.title.focus();
    });
  }

  form.addEventListener('submit', e => {
    e.preventDefault();
    const f = form.elements;
    const movie = M.makeMovie({
      id: f.id.value || undefined,
      title: f.title.value, date: f.date.value, time: f.time.value, format: f.format.value,
      screen: getScreen(), seat: f.seat.value, notes: f.notes.value, rating: ui.rating, imdb: f.imdb.value
    });
    // Keep looked-up details unless the film itself changed (then Claude looks it up again).
    const before = f.id.value && state.movies.find(x => x.id === f.id.value);
    if (before && before.info && M.titleKey(before.title) === M.titleKey(movie.title) && (before.imdb || '') === movie.imdb) {
      movie.info = before.info;
    }
    if (!movie.title || !movie.date) { toast('A film needs a title and a date.'); return; }
    const editing = !!f.id.value;
    (async () => {
      if (!editing && state.movies.some(x => M.sameViewing(x, movie)) &&
        !await ask(movie.title + ' is already logged on ' + niceDate(movie.date) + '. Log it again?', 'Log again')) {
        return;
      }
      const saveBtn = $('#saveBtn');
      saveBtn.disabled = true;
      const ok = await attempt(() => Store.saveMovie(movie));
      saveBtn.disabled = false;
      if (!ok) return;
      const seen = state.movies.filter(x => M.titleKey(x.title) === M.titleKey(movie.title)).length;
      toast((editing ? 'Updated ' : 'Logged ') + movie.title +
        (!editing ? ' — film #' + state.movies.length + (seen > 1 ? ', your ' + ordinal(seen) + ' viewing' : '') : ''));
      resetForm();
      renderLog();
    })();
  });

  function ordinal(n) {
    const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  $('#cancelEdit').addEventListener('click', () => { resetForm(); location.hash = '#films'; });
  $('#deleteBtn').addEventListener('click', async () => {
    const id = form.elements.id.value;
    const m = state.movies.find(x => x.id === id);
    if (!m || !await ask('Delete ' + m.title + ' (' + niceDate(m.date) + ')?', 'Delete', true)) return;
    if (await attempt(() => Store.deleteMovie(id), 'Deleted ' + m.title)) {
      resetForm();
      location.hash = '#films';
    }
  });

  function fillDatalist(id, values) {
    const dl = $(id);
    clear(dl);
    values.forEach(v => dl.appendChild(el('option', { value: v })));
  }

  function renderLog() {
    if (!form.elements.date.value) resetForm();
    const byUse = (key) => {
      const counts = new Map();
      state.movies.forEach(m => { if (m[key]) counts.set(m[key], (counts.get(m[key]) || 0) + 1); });
      return Array.from(counts).sort((a, b) => b[1] - a[1]).map(x => x[0]);
    };
    fillScreenSelect();
    fillDatalist('#seatList', byUse('seat').slice(0, 30));
    fillDatalist('#titleList', Array.from(new Set(M.sortByDate(state.movies, true).map(m => m.title))).slice(0, 200));

    renderPending($('#pendingLog'));
    const list = $('#recentList');
    clear(list);
    const recent = M.sortByDate(state.movies, true).slice(0, 6);
    $('#recentCard').hidden = !recent.length;
    recent.forEach(m => list.appendChild(el('li', null, [
      el('button', { type: 'button', class: 'linklike', text: m.title, onclick: () => editMovie(m.id) }),
      el('span', { class: 'muted', text: ' ' + niceDate(m.date) + ' \u00b7 ' + [m.format, m.screen, m.seat].filter(Boolean).join(' \u00b7 ') })
    ])));
  }

  /* ---------- film details (looked up by Claude from TMDB and IMDb) ---------- */
  const TMDB_IMG = 'https://image.tmdb.org/t/p/';

  // In the artifact posters are its own files (it can't load remote images); elsewhere they come from TMDB.
  function posterSrc(m, big) {
    return infoPoster(m.info, big);
  }

  function infoPoster(i, big) {
    if (!i) return '';
    if (Store.mode === 'claude') return i.posterFile || '';
    return i.poster ? TMDB_IMG + (big ? 'w342' : 'w92') + i.poster : '';
  }

  function thumb(m, cls) {
    const src = posterSrc(m, cls === 'poster-big');
    return src
      ? el('img', { class: cls, src, alt: '', loading: cls === 'poster-big' ? null : 'lazy', decoding: 'async' })
      : el('span', { class: cls + ' no-poster', 'aria-hidden': 'true' });
  }

  // New or changed films, and films whose suggested match you picked, wait for Claude to look them up.
  function waitingList() {
    return state.movies.filter(m => !m.info || m.info.status === 'chosen' || Store.rechecks.has(m.id));
  }
  function waitingForDetails() {
    return waitingList().length;
  }

  const canLookUp = () => Store.mode === 'claude' && !Store.readOnly;

  /*
   * "Look up again": note the films in the database (so the next look-up includes them) and ask
   * Claude to do it now, through a comment on the artifact that wakes Claude Code.
   */
  async function lookUp(list, btn) {
    if (!list.length) return;
    if (btn) btn.disabled = true;
    try {
      if (!await attempt(() => Store.requestRecheck(list))) return;
      const names = list.slice(0, 30).map(m => m.title + ' (' + m.id + ', seen ' + m.date + ')');
      if (list.length > 30) names.push('and ' + (list.length - 30) + ' more in the recheck collection');
      const text = 'Please look up film details for ' + plural(list.length, 'film') +
        ' (Movie Tracker: the "look up my new films" steps in CLAUDE.md, including the recheck collection): ' + names.join('; ') + '.';
      const result = await Store.askClaude(text, document.querySelector('.brand'));
      const what = list.length === 1 ? list[0].title : plural(list.length, 'film');
      if (result === 'sent') toast('Asked Claude to look up ' + what + '. The details will appear here when it\u2019s done, usually within a few minutes.');
      else if (result === 'consent') toast('Saved for later: the page wasn\u2019t allowed to message Claude. Ask Claude Code to look up my new films.');
      else toast('Saved for later: Claude isn\u2019t connected right now. Ask Claude Code to look up my new films.');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // Films Claude couldn't match, or wasn't sure about: you pick the right one.
  function needsMatch(m) {
    return !Store.readOnly && !!m.info && (m.info.status === 'none' || m.info.status === 'review');
  }

  function renderPending(node) {
    const n = Store.readOnly ? 0 : waitingForDetails();
    const unmatched = Store.readOnly ? 0 : state.movies.filter(needsMatch).length;
    node.hidden = !n && !unmatched;
    clear(node);
    if (unmatched) {
      node.append(el('span', { class: 'pending-line' }, [
        plural(unmatched, 'film needs', 'films need') + ' you to pick the right match. ',
        el('a', { href: '#films', text: 'Show ' + (unmatched === 1 ? 'it' : 'them'), onclick: () => { ui.needsMatch = true; } })
      ]));
    }
    if (n) {
      node.append(el('span', { class: 'pending-line' }, [plural(n, 'film is', 'films are') +
        ' waiting for details (poster, cast, IMDb rating). '].concat(canLookUp()
        ? [el('button', { type: 'button', class: 'small', text: 'Look up now', onclick: e => lookUp(waitingList(), e.currentTarget) })]
        : ['Ask Claude Code to ', el('em', { text: 'look up my new films' }), '.'])));
    }
  }

  /*
   * Point viewings at a film by its IMDb ID. Claude looks the film up again at the next
   * "look up my new films"; a suggestion you picked shows straight away.
   */
  async function pinFilm(list, imdb, chosen) {
    const ok = await attempt(async () => {
      for (const v of list) {
        const next = Object.assign({}, v, { imdb });
        delete next.info;
        if (Store.mode !== 'claude' && chosen) next.info = Object.assign({}, chosen, { status: 'chosen' });
        await Store.saveMovie(next);
      }
    });
    if (ok) {
      toast(chosen ? 'Matched ' + plural(list.length, 'viewing') + ' to ' + chosen.matchedTitle + (chosen.year ? ' (' + chosen.year + ')' : '') + '.'
        : 'Saved the IMDb link. Ask Claude Code to look up my new films to fetch its details.');
    }
    return ok;
  }

  function imdbForm(list, label) {
    const input = el('input', { type: 'text', inputmode: 'url', autocomplete: 'off', placeholder: 'https://www.imdb.com/title/tt…', 'aria-label': 'IMDb link', class: 'imdb-input' });
    const err = el('p', { class: 'small bad', role: 'alert', hidden: true });
    return el('form', { class: 'imdb-form', onsubmit: async e => {
      e.preventDefault();
      const tt = M.imdbIdFrom(input.value);
      if (!tt) { err.textContent = 'That doesn\u2019t look like an IMDb film link. It should contain tt followed by numbers.'; err.hidden = false; input.focus(); return; }
      err.hidden = true;
      const known = list[0].info && (list[0].info.candidates || []).find(c => c.imdbId === tt);
      await pinFilm(list, tt, known || null);
    } }, [
      el('label', { class: 'small' }, [label, ' ', el('a', { href: 'https://www.imdb.com/find/?s=tt&q=' + encodeURIComponent(list[0].title), target: '_blank', rel: 'noopener', text: 'Search IMDb \u2197' })]),
      el('div', { class: 'imdb-row' }, [input, el('button', { type: 'submit', class: 'small', text: 'Use this film' })]),
      err
    ]);
  }

  function candidateCard(c, list) {
    const facts = [c.year, runtimeText(c.runtime), c.director ? 'dir. ' + c.director : ''].filter(Boolean).join(' \u00b7 ');
    const src = infoPoster(c, false);
    return el('li', { class: 'candidate' }, [
      src ? el('img', { class: 'poster-thumb', src, alt: '', decoding: 'async' }) : el('span', { class: 'poster-thumb no-poster', 'aria-hidden': 'true' }),
      el('div', { class: 'candidate-main' }, [
        el('strong', { text: c.matchedTitle }),
        facts ? el('span', { class: 'muted small', text: ' ' + facts }) : null,
        c.cast && c.cast.length ? el('span', { class: 'candidate-line muted small', text: c.cast.slice(0, 3).join(', ') }) : null,
        c.overview ? el('span', { class: 'candidate-line candidate-plot small', text: c.overview }) : null,
        el('a', { class: 'small', href: 'https://www.imdb.com/title/' + c.imdbId + '/', target: '_blank', rel: 'noopener', text: 'IMDb \u2197' })
      ]),
      el('button', { type: 'button', class: 'small', text: 'This one', 'aria-label': 'Match to ' + c.matchedTitle + (c.year ? ' (' + c.year + ')' : ''), onclick: () => pinFilm(list, c.imdbId, c) })
    ]);
  }

  // The "Which film is this?" box in the detail panel.
  function matchPicker(m, viewings) {
    const list = viewings.filter(needsMatch);
    const cands = (m.info.candidates || []).filter(c => c.imdbId);
    const sure = m.info.status === 'review';
    return el('section', { class: 'match-picker', 'aria-labelledby': 'pickTitle' }, [
      el('h3', { id: 'pickTitle', text: sure ? 'Is this the right film?' : 'Which film is this?' }),
      el('p', { class: 'muted small', text: (sure ? 'Claude wasn\u2019t sure about this match.' : 'Claude couldn\u2019t find a match for \u201c' + m.title + '\u201d.') +
        (cands.length ? ' Pick the film you saw' : ' Paste the film\u2019s IMDb link') +
        (list.length > 1 ? ' and all ' + list.length + ' of these viewings will use it.' : '.') }),
      cands.length ? el('ul', { class: 'candidates' }, cands.map(c => candidateCard(c, list))) : null,
      imdbForm(list, cands.length ? 'None of these? Paste its IMDb link.' : 'IMDb link:')
    ]);
  }

  function sameFilm(a, b) {
    if (a.info && b.info && a.info.tmdbId && b.info.tmdbId) return a.info.tmdbId === b.info.tmdbId;
    return M.titleKey(a.title) === M.titleKey(b.title);
  }

  function runtimeText(min) {
    if (!min) return '';
    const h = Math.floor(min / 60), mm = min % 60;
    return (h ? h + 'h ' : '') + (mm ? mm + 'm' : '').trim();
  }

  function showDetail(id, again) {
    const m = state.movies.find(x => x.id === id);
    if (!m) { if (again) closeDetail(); return; }
    ui.detailId = id;
    const scroll = again ? $('#detail .detail').scrollTop : 0;
    const i = m.info && m.info.status !== 'none' ? m.info : null;
    const body = $('#detailBody');
    clear(body);
    const viewings = M.sortByDate(state.movies.filter(x => sameFilm(x, m)));
    const facts = i ? [i.year, runtimeText(i.runtime), (i.genres || []).join(', ')].filter(Boolean).join(' \u00b7 ') : '';
    const rows = [];
    if (i && i.director) rows.push(['Director', i.director]);
    if (i && i.cast && i.cast.length) rows.push(['Cast', i.cast.join(', ')]);
    body.appendChild(el('div', { class: 'detail-grid' }, [
      thumb(m, 'poster-big'),
      el('div', { class: 'detail-main' }, [
        el('h2', { id: 'detailTitle', text: i && i.matchedTitle ? i.matchedTitle : m.title }),
        facts ? el('p', { class: 'muted detail-facts', text: facts }) : null,
        i && i.imdbRating ? el('p', { class: 'detail-rating' }, [
          el('strong', { text: i.imdbRating.toFixed(1) }), el('span', { class: 'muted', text: ' / 10 on IMDb' +
            (i.imdbVotes ? ' \u00b7 ' + i.imdbVotes.toLocaleString('en-GB') + ' votes' : '') })
        ]) : null,
        i && i.overview ? el('p', { class: 'detail-plot', text: i.overview }) : null,
        rows.length ? el('dl', { class: 'detail-facts-list' }, rows.map(r =>
          el('div', null, [el('dt', { text: r[0] }), el('dd', { text: r[1] })]))) : null,
        !i && !needsMatch(m) ? el('p', { class: 'muted', text: m.info ? 'No details found for this film.' : 'Details haven\u2019t been looked up yet.' }) : null,
        i && i.imdbId ? el('p', null, el('a', { href: 'https://www.imdb.com/title/' + i.imdbId + '/', target: '_blank', rel: 'noopener', text: 'Open on IMDb \u2197' })) : null,
        i && i.status === 'chosen' ? el('p', { class: 'muted small', text: 'You picked this film. Ask Claude Code to look up my new films to confirm it.' }) : null
      ])
    ]));
    if (canLookUp()) {
      const queued = viewings.filter(v => Store.rechecks.has(v.id)).length;
      body.appendChild(el('p', { class: 'lookup-row' }, [
        el('button', { type: 'button', class: 'ghost small', text: queued ? 'Ask Claude again' : 'Look up again',
          onclick: e => lookUp(viewings, e.currentTarget) }),
        el('span', { class: 'muted small', text: queued
          ? 'Waiting for Claude to look this film up again.'
          : 'Changed the title or IMDb link? Look the film up again to refresh its details.' })
      ]));
    }
    if (needsMatch(m)) body.appendChild(matchPicker(m, viewings));
    else if (!Store.readOnly && i) {
      body.appendChild(el('details', { class: 'wrong-film' }, [
        el('summary', { class: 'small', text: 'Wrong film?' }),
        imdbForm(viewings, 'Paste the right film\u2019s IMDb link and ' + (viewings.length > 1 ? 'all ' + viewings.length + ' viewings' : 'this viewing') + ' will use it.')
      ]));
    }
    body.appendChild(el('h3', { text: viewings.length > 1 ? 'Your ' + viewings.length + ' viewings' : 'Your viewing' }));
    body.appendChild(el('ul', { class: 'viewings' }, viewings.map(v => el('li', null, [
      el('span', null, [
        el('strong', { class: 'nowrap', text: niceDate(v.date) }),
        el('span', { class: 'muted', text: ' \u00b7 ' + [v.format, v.screen, v.seat ? 'seat ' + v.seat : ''].filter(Boolean).join(' \u00b7 ') }),
        v.rating ? el('span', { class: 'stars-cell', text: ' ' + stars(v.rating) }) : null
      ]),
      Store.readOnly ? null : el('button', { type: 'button', class: 'ghost small', text: 'Edit', 'aria-label': 'Edit viewing on ' + niceDate(v.date), onclick: () => { closeDetail(); editMovie(v.id); } })
    ]))));
    if (i) body.appendChild(el('p', { class: 'muted small attribution', text: 'Film details and posters from TMDB; ratings from IMDb. This product uses the TMDB API but is not endorsed or certified by TMDB.' }));
    const modal = $('#detail');
    if (again) {
      $('#detail .detail').scrollTop = scroll;
      if (!modal.contains(document.activeElement)) $('#detailClose').focus(); // the focused button was replaced
      return;
    }
    modal.hidden = false;
    detailOpener = document.activeElement;
    $('#detailClose').focus();
  }

  let detailOpener = null;
  function closeDetail() {
    $('#detail').hidden = true;
    ui.detailId = '';
    if (detailOpener && detailOpener.focus) detailOpener.focus();
  }
  $('#detailClose').addEventListener('click', closeDetail);
  $('#detail').addEventListener('click', e => { if (e.target.id === 'detail') closeDetail(); });
  $('#detail').addEventListener('keydown', e => { if (e.key === 'Escape') closeDetail(); });

  /* ---------- films list ---------- */
  function populateFilters() {
    const years = Array.from(new Set(state.movies.map(m => m.date.slice(0, 4)))).sort().reverse();
    const fy = $('#filterYear'), ff = $('#filterFormat');
    const keepY = fy.value, keepF = ff.value;
    fy.length = 1; ff.length = 1;
    years.forEach(y => fy.appendChild(el('option', { value: y, text: y })));
    Array.from(new Set(state.movies.map(m => m.format))).sort().forEach(f => ff.appendChild(el('option', { value: f, text: f })));
    fy.value = years.includes(keepY) ? keepY : '';
    ff.value = keepF;
  }

  function renderFilms() {
    populateFilters();
    drawFilmRows();
  }

  function drawFilmRows() {
    const unmatched = state.movies.filter(needsMatch).length;
    if (!unmatched) ui.needsMatch = false;
    const q = $('#search').value.trim().toLowerCase();
    const y = $('#filterYear').value, f = $('#filterFormat').value;
    let rows = state.movies.filter(m =>
      (!y || m.date.startsWith(y + '-')) && (!f || m.format === f) && (!ui.needsMatch || needsMatch(m)) &&
      (!q || [m.title, m.screen, m.seat, m.format, m.notes].concat(m.info ? [m.info.matchedTitle, m.info.director,
        (m.info.genres || []).join(' '), (m.info.cast || []).join(' ')] : []).join(' ').toLowerCase().includes(q)));
    const { key, desc } = ui.sort;
    rows.sort((a, b) => {
      let av = a[key] || '', bv = b[key] || '';
      if (key === 'rating') { av = a.rating || 0; bv = b.rating || 0; }
      const cmp = typeof av === 'number' ? av - bv : String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' });
      return (desc ? -cmp : cmp) || (a.date < b.date ? 1 : -1);
    });

    document.querySelectorAll('th.sortable').forEach(th => {
      th.setAttribute('aria-sort', th.dataset.sort === key ? (desc ? 'descending' : 'ascending') : 'none');
    });
    const nb = $('#needsMatchBtn');
    nb.hidden = !unmatched;
    nb.textContent = 'Needs a match (' + unmatched + ')';
    nb.setAttribute('aria-pressed', String(ui.needsMatch));
    $('#filmCount').textContent = rows.length === state.movies.length
      ? plural(rows.length, 'film') : rows.length + ' of ' + plural(state.movies.length, 'film');

    const tbody = $('#filmRows');
    clear(tbody);
    if (!state.movies.length) {
      tbody.appendChild(el('tr', null, el('td', { colspan: '8', class: 'empty' }, [
        'No films yet.', Store.readOnly ? null : ' ', Store.readOnly ? null : el('a', { href: '#data', text: 'Import your CSV' }),
        Store.readOnly ? null : ' or ', Store.readOnly ? null : el('a', { href: '#log', text: 'log a film' }), Store.readOnly ? null : '.'
      ])));
      return;
    }
    const frag = document.createDocumentFragment();
    rows.forEach(m => {
      frag.appendChild(el('tr', { class: 'film-row', onclick: e => { if (!e.target.closest('button, a')) showDetail(m.id); } }, [
        el('td', { class: 'thumb-col' }, thumb(m, 'poster-thumb')),
        el('td', { class: 'nowrap num', text: niceDate(m.date) }),
        el('td', null, [el('button', { type: 'button', class: 'linklike film-title', text: m.title, onclick: () => showDetail(m.id) }),
          needsMatch(m) ? el('span', { class: 'match-flag', text: m.info.status === 'none' ? 'No match' : 'Check match' }) : null,
          m.notes ? el('span', { class: 'film-notes muted', text: m.notes }) : null]),
        el('td', null, el('span', { class: 'chip fmt-' + m.format.replace(/\W+/g, '').toLowerCase(), text: m.format })),
        el('td', { class: 'nowrap', text: m.screen || '\u2014' }),
        el('td', { class: 'nowrap num', text: m.seat || '\u2014' }),
        el('td', { class: 'nowrap stars-cell', 'aria-label': m.rating ? plural(m.rating, 'star') : 'Not rated', text: stars(m.rating) }),
        el('td', { class: 'nowrap edit-only' }, el('button', {
          type: 'button', class: 'ghost small', text: 'Edit', 'aria-label': 'Edit ' + m.title, onclick: () => editMovie(m.id)
        }))
      ]));
    });
    tbody.appendChild(frag);
  }

  ['#search', '#filterYear', '#filterFormat'].forEach(s => $(s).addEventListener('input', drawFilmRows));
  $('#needsMatchBtn').addEventListener('click', () => { ui.needsMatch = !ui.needsMatch; drawFilmRows(); });
  document.querySelectorAll('th.sortable').forEach(th => {
    th.tabIndex = 0;
    const go = () => {
      const k = th.dataset.sort;
      ui.sort = { key: k, desc: ui.sort.key === k ? !ui.sort.desc : (k === 'date' || k === 'rating') };
      drawFilmRows();
    };
    th.addEventListener('click', go);
    th.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  });

  /* ---------- stats ---------- */
  function tile(label, value, sub) {
    return el('div', { class: 'tile' }, [
      el('div', { class: 'tile-label', text: label }),
      el('div', { class: 'tile-value', text: value }),
      sub ? el('div', { class: 'tile-sub', text: sub }) : null
    ]);
  }

  function panel(title, body, opts) {
    opts = opts || {};
    return el('section', { class: 'card panel' + (opts.wide ? ' span-2' : '') }, [
      el('h2', { text: title }),
      opts.sub ? el('p', { class: 'muted small', text: opts.sub }) : null,
      body
    ]);
  }

  function renderStats() {
    const body = $('#statsBody');
    clear(body);
    const picker = $('#yearPicker');
    clear(picker);

    if (!state.movies.length) {
      body.appendChild(el('div', { class: 'card empty' }, Store.readOnly ? 'No films yet.'
        : ['No films yet. ', el('a', { href: '#data', text: 'Import your CSV' }), ' to see your stats.']));
      return;
    }

    const now = today();
    const s0 = Stats.compute(state.movies, { today: now });
    if (ui.statsYear && !s0.years.includes(ui.statsYear)) ui.statsYear = '';
    [''].concat(s0.years.slice().reverse()).forEach(y => {
      picker.appendChild(el('button', {
        type: 'button', role: 'radio', 'aria-checked': String(ui.statsYear === y), class: ui.statsYear === y ? 'on' : '',
        text: y || 'All time', onclick: () => { ui.statsYear = y; renderStats(); }
      }));
    });

    const s = Stats.compute(state.movies, { today: now, year: ui.statsYear, settings: state.settings });
    const yr = ui.statsYear;
    const isCurrentYear = yr === now.slice(0, 4);

    if (!s.total) {
      body.appendChild(el('div', { class: 'card empty', text: 'No films logged in ' + yr + '.' }));
      return;
    }

    // Headline tiles
    const tiles = el('div', { class: 'tiles' }, [
      tile(yr ? 'Films in ' + yr : 'Films seen', s.total.toLocaleString('en-GB'),
        yr ? (isCurrentYear ? 'so far this year' : '') : 'since ' + niceDate(s.first.date)),
      tile('Different films', s.distinct.toLocaleString('en-GB'),
        s.total - s.distinct ? plural(s.total - s.distinct, 'repeat viewing') : 'no repeats'),
      tile('Per month', s.perMonth.toFixed(1), 'average over ' + plural(s.months, 'month')),
      tile('Favourite seat', s.favouriteSeat ? s.favouriteSeat.label : '\u2014',
        s.favouriteSeat ? plural(s.favouriteSeat.count, 'time') : ''),
      tile('Favourite day', s.favouriteWeekday, ''),
      tile('Unlimited screenings', s.unlimitedScreenings.toLocaleString('en-GB'),
        s.unlimitedScreenings ? Math.round(s.unlimitedScreenings / s.total * 100) + '% of your visits' : 'members-only previews'),
      tile('Premium formats', Math.round(s.premiumShare * 100) + '%', 'IMAX, 4DX, ScreenX & SuperScreen'),
      !yr || isCurrentYear ? tile('Last visit', s.daysSinceLast === 0 ? 'Today' : plural(s.daysSinceLast, 'day') + ' ago',
        s.last ? s.last.title : '') : null,
      s.avgRating ? tile('Average rating', s.avgRating.toFixed(1) + ' \u2605', plural(s.rated, 'rated film')) : null
    ]);
    body.appendChild(tiles);

    const grid = el('div', { class: 'grid-2' });
    body.appendChild(grid);

    // Unlimited value
    if (s.value) {
      const v = s.value;
      const good = v.saved >= 0;
      grid.appendChild(panel('Unlimited card value', el('div', { class: 'value' }, [
        el('div', { class: 'value-hero' }, [
          el('span', { class: 'value-num ' + (good ? 'pos' : 'neg'), text: (good ? '' : '\u2212') + money(Math.abs(v.saved)) }),
          el('span', { class: 'muted', text: good ? ' saved versus buying tickets' : ' more than buying tickets' })
        ]),
        el('dl', { class: 'value-list' }, [
          ['Tickets would have cost', money(v.ticketValue)],
          ['Membership (' + plural(v.months, 'month') + ')', money(v.fees)],
          v.extrasPaid ? ['Member fees paid', money(v.extrasPaid)] : null,
          ['Cost per film', money(v.costPerFilm)],
          ['Break-even', plural(v.breakEvenFilms, 'standard film') + ' a month']
        ].filter(Boolean).map(([k, val]) => el('div', null, [el('dt', { text: k }), el('dd', { text: val })])))
      ]), { wide: true, sub: 'Based on the prices in Data \u203a Unlimited card value. Ticket prices are estimates; adjust them to match your cinema.' }));
    } else if (!Store.readOnly) {
      grid.appendChild(el('section', { class: 'card panel span-2 callout' }, [
        el('h2', { text: 'How much has Unlimited saved you?' }),
        el('p', null, ['Add your monthly fee in ', el('a', { href: '#data', text: 'Data \u203a Unlimited card value' }), ' to see it here.'])
      ]));
    }

    // Over time
    if (!yr) {
      grid.appendChild(panel('Films per year', columns(s.perYear.map(p => ({
        label: p.label, count: p.count,
        note: p.label === now.slice(0, 4) ? 'so far' : null
      })), { label: 'Films per year' }), { wide: true, sub: now.slice(0, 4) + ' is the year so far.' }));
    } else {
      grid.appendChild(panel('Films per month in ' + yr, columns(s.perMonthOfYear.map(p => ({ label: p.label, count: p.count })),
        { label: 'Films per month in ' + yr }), { wide: true }));
    }

    grid.appendChild(panel('Every month at a glance', heatmap(s.heatmap, M.MONTHS, { selected: yr }), { wide: true }));

    grid.appendChild(panel('Formats', hbars(s.byFormat, { percent: true })));
    grid.appendChild(panel('Day of the week', columns(s.byWeekday, { label: 'Films by day of the week', width: 380, height: 200 })));
    grid.appendChild(panel('Screens', hbars(s.byScreen.slice(0, 10)), { sub: s.byScreen.length > 10 ? 'Top 10 of ' + s.byScreen.length : null }));
    grid.appendChild(panel('Favourite seats', hbars(s.topSeats)));
    grid.appendChild(panel('Which row?', columns(s.byRow, { label: 'Films by seat row', width: 380, height: 200 }), { sub: 'Row letter, front (A) to back.' }));

    // Records
    const r = s.records;
    const recs = el('dl', { class: 'records' });
    const rec = (k, v, sub) => { recs.appendChild(el('dt', { text: k })); recs.appendChild(el('dd', null, [v, sub ? el('span', { class: 'muted small block', text: sub }) : null])); };
    rec('Busiest month', niceMonth(r.busiestMonth.month), plural(r.busiestMonth.count, 'film'));
    rec('Busiest week', plural(r.busiestWeek.count, 'film'), 'week of ' + niceDate(r.busiestWeek.weekOf));
    if (r.busiestDay.count > 1) rec('Most in one day', plural(r.busiestDay.count, 'film'), niceDate(r.busiestDay.date));
    if (r.longestStreak && r.longestStreak.days > 1) rec('Longest daily streak', plural(r.longestStreak.days, 'day'),
      niceDate(r.longestStreak.from) + ' \u2013 ' + niceDate(r.longestStreak.to));
    if (r.longestGap) rec('Longest gap', plural(r.longestGap.days, 'day'),
      r.longestGap.from.title + ' \u2192 ' + r.longestGap.to.title);
    rec('First film', s.first.title, niceDate(s.first.date));
    rec('Latest film', s.last.title, niceDate(s.last.date));
    grid.appendChild(panel('Records', recs));

    // Repeats
    const reps = s.repeats.slice(0, 12);
    grid.appendChild(panel('Seen more than once', reps.length ? el('ul', { class: 'repeats' }, reps.map(x => el('li', null, [
      el('span', { class: 'film-title', text: x.title }),
      el('span', { class: 'count', text: '\u00d7' + x.count }),
      el('span', { class: 'muted small block', text: x.viewings.map(v => v.format + ' ' + niceDate(v.date, { year: '2-digit' })).join(' \u00b7 ') })
    ]))) : el('p', { class: 'muted', text: 'Every film seen once.' }),
    { sub: s.repeats.length > 12 ? 'Top 12 of ' + s.repeats.length : null }));

    if (s.topRated.length) {
      grid.appendChild(panel('Top rated', el('ol', { class: 'repeats' }, s.topRated.map(m => el('li', null, [
        el('span', { class: 'film-title', text: m.title }), el('span', { class: 'count stars-cell', text: stars(m.rating) }),
        el('span', { class: 'muted small block', text: niceDate(m.date) })
      ])))));
    }
  }

  /* ---------- data: import / export / settings ---------- */
  $('#importFile').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const text = CSV.decode(await file.arrayBuffer());
    const replace = document.querySelector('input[name="importMode"]:checked').value === 'replace';
    if (replace && state.movies.length &&
      !await ask('Replace all ' + plural(state.movies.length, 'film') + ' with the contents of ' + file.name + '?', 'Replace', true)) {
      return;
    }
    let result;
    try {
      result = /^\s*[[{]/.test(text) ? M.importJSON(text, replace ? [] : state.movies) : M.importCSV(text, replace ? [] : state.movies);
    } catch (err) {
      toast('Could not read ' + file.name + ': ' + err.message);
      return;
    }
    const prog = progressDialog('Saving films');
    const ok = await attempt(async () => {
      if (replace) await Store.replaceAll(result.movies, prog.update);
      else await Store.addMany(result.movies, prog.update);
      if (result.settings && !(state.settings.monthlyFee > 0)) await Store.saveSettings(result.settings);
    });
    prog.close();
    if (ok) showImportReport(file.name, result);
  });

  function showImportReport(name, r) {
    const box = $('#importReport');
    clear(box);
    const items = [el('li', { text: 'Imported ' + plural(r.movies.length, 'film') + ' from ' + name + '.' })];
    if (r.duplicates) items.push(el('li', { text: 'Skipped ' + plural(r.duplicates, 'duplicate') + ' (same film on the same day).' }));
    r.skipped.forEach(s => items.push(el('li', { class: 'warn', text: 'Row ' + s.line + ' skipped: ' + s.reason })));
    r.warnings.forEach(w => items.push(el('li', { class: 'warn' }, [
      'Row ' + w.line + ': ' + w.message + ' ',
      el('button', { type: 'button', class: 'linklike', text: 'Fix it', onclick: () => editMovie(w.id) })
    ])));
    box.appendChild(el('div', { class: 'report' }, [el('ul', null, items),
      el('p', null, [el('a', { href: '#stats', text: 'See your stats →' })])]));
    renderStorageInfo();
  }

  $('#exportBtn').addEventListener('click', () => {
    if (!state.movies.length) { toast('Nothing to export yet.'); return; }
    attempt(() => Store.download('movies-' + today() + '.csv', '﻿' + M.exportCSV(state.movies), 'text/csv;charset=utf-8'));
  });

  $('#clearBtn').addEventListener('click', async () => {
    if (!state.movies.length) return;
    if (!await ask('Delete all ' + plural(state.movies.length, 'film') + '? Download a CSV first if you want to keep them.', 'Delete all', true)) return;
    const prog = progressDialog('Deleting films');
    await attempt(() => Store.deleteAll(prog.update), 'All films deleted.');
    prog.close();
  });

  /* ---------- publish snapshot for GitHub Pages ---------- */
  function snapshotText() {
    const snap = Store.snapshot();
    if (!$('#publishSettings').checked) delete snap.settings;
    return JSON.stringify(snap, null, 1);
  }

  $('#publishDownload').addEventListener('click', async () => {
    if (!state.movies.length) { toast('Nothing to publish yet.'); return; }
    let saved = false;
    if (await attempt(async () => { saved = await Store.download('movies.json', snapshotText(), 'application/json'); }) && saved) {
      $('#publishInfo').textContent = 'Saved. Commit it to the repository as data/movies.json.';
    }
  });

  $('#publishCopy').addEventListener('click', async () => {
    if (!state.movies.length) { toast('Nothing to publish yet.'); return; }
    try {
      await navigator.clipboard.writeText(snapshotText());
      $('#publishInfo').textContent = 'Copied ' + plural(state.movies.length, 'film') + '. Paste into data/movies.json.';
    } catch (e) {
      toast('Copy was blocked by the browser.');
    }
  });

  const settingsForm = $('#settingsForm');
  M.FORMATS.forEach(f => {
    $('#priceRows').appendChild(el('tr', null, [
      el('th', { scope: 'row', text: f }),
      el('td', null, el('input', { type: 'number', min: '0', step: '0.01', 'data-price': f, 'aria-label': f + ' full ticket price' })),
      el('td', null, el('input', { type: 'number', min: '0', step: '0.01', 'data-extra': f, 'aria-label': f + ' member price' }))
    ]));
  });

  function fillSettings() {
    const st = state.settings;
    settingsForm.elements.monthlyFee.value = st.monthlyFee || '';
    settingsForm.elements.memberSince.value = st.memberSince || '';
    settingsForm.querySelectorAll('[data-price]').forEach(i => { i.value = st.prices[i.dataset.price] ?? ''; });
    settingsForm.querySelectorAll('[data-extra]').forEach(i => { i.value = st.extras[i.dataset.extra] ?? ''; });
  }

  function renderStorageInfo() {
    const n = plural(state.movies.length, 'film');
    $('#storageWhere').textContent = Store.mode === 'claude'
      ? 'Your films are saved in this Claude artifact, so they’re there on any device where you open it. Download a CSV for your own backup.'
      : 'Your films are saved in this browser only. Download a CSV regularly as a backup, or to move them to another device.';
    $('#storageInfo').textContent = n + (Store.mode === 'claude' ? ' saved in the artifact.' : ' stored in this browser.');
    renderPending($('#pendingData'));
  }

  function renderData() {
    fillSettings();
    renderStorageInfo();
  }

  settingsForm.addEventListener('submit', async e => {
    e.preventDefault();
    const fee = parseFloat(settingsForm.elements.monthlyFee.value);
    const next = JSON.parse(JSON.stringify(state.settings));
    next.monthlyFee = fee > 0 ? fee : null;
    next.memberSince = settingsForm.elements.memberSince.value || '';
    settingsForm.querySelectorAll('[data-price]').forEach(i => { next.prices[i.dataset.price] = parseFloat(i.value) || 0; });
    settingsForm.querySelectorAll('[data-extra]').forEach(i => { next.extras[i.dataset.extra] = parseFloat(i.value) || 0; });
    if (await attempt(() => Store.saveSettings(next))) {
      $('#settingsSaved').textContent = 'Saved.';
      setTimeout(() => { $('#settingsSaved').textContent = ''; }, 2500);
    }
  });

  /* ---------- boot ---------- */
  bindTooltips(document.body, $('#tooltip'));
  resetForm();
  Store.onChange(refresh);
  route();
  Store.init().catch(err => { toast('Could not load films: ' + err.message); });
})();
