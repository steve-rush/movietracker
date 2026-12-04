/*
 * Where films are kept. Three modes, picked at start-up:
 *   claude    – running as a Claude artifact: films live in the artifact's database,
 *               so they follow you between devices and Claude can read them.
 *   published – served from a website (e.g. GitHub Pages) with data/movies.json beside the
 *               page: a read-only snapshot.
 *   local     – anywhere else (e.g. index.html opened from disk): this browser's localStorage.
 */
(function (root) {
  'use strict';

  const LOCAL_KEY = 'movietracker.v1';
  const MOVIES = 'movies';
  const SETTINGS_DOC = 'config/settings';
  const RECHECK = 'recheck';   // claude mode: films you asked Claude to look up again (doc id = film id)
  const DEFAULT_SETTINGS = {
    monthlyFee: null,
    memberSince: '',
    prices: { 'Standard': 13.99, 'IMAX': 18.49, 'IMAX 3D': 19.49, '4DX': 18.99, 'ScreenX': 16.99,
      'SuperScreen': 15.99, 'Unlimited Screening': 13.99, 'Event': 15.00 },
    extras: { 'Standard': 0, 'IMAX': 0, 'IMAX 3D': 0, '4DX': 0, 'ScreenX': 0,
      'SuperScreen': 0, 'Unlimited Screening': 0, 'Event': 0 }
  };

  const listeners = [];
  const Store = {
    mode: 'loading',
    readOnly: false,
    ready: false,
    stale: false,          // claude mode: database not confirmed yet
    publishedAt: '',
    movies: [],
    rechecks: new Set(),   // ids of films waiting for Claude to look them up again
    settings: withDefaults(null),
    onChange(fn) { listeners.push(fn); },
    init, saveMovie, deleteMovie, requestRecheck, askClaude, saveSettings, addMany, replaceAll, deleteAll, download, snapshot,
    DEFAULT_SETTINGS
  };

  let db = null;
  let downloads = null;
  let comments = null;     // claude mode: posts a request to Claude as a comment on the artifact
  let rawMovies = [];      // claude mode: films as stored in the database
  let details = {};        // claude mode: data/details.json, film details looked up by Claude

  /*
   * Join looked-up details (poster, cast, IMDb rating...) to films. An entry only applies while the
   * film's title and IMDb link are what they were when it was looked up.
   */
  /*
   * The title to show once Claude has matched a film: its official title with typos fixed
   * (`info.title`, worked out by tools/enrich.js), or for a suggestion you picked, your title with
   * the official capitalisation.
   */
  function properlyCased(m) {
    const i = m.info;
    if (!root.Movies || !i || !i.matchedTitle || (i.status !== 'matched' && i.status !== 'chosen')) return m;
    const title = i.status === 'matched' && i.title ? i.title : root.Movies.properTitle(m.title, i.matchedTitle);
    return title === m.title ? m : Object.assign({}, m, { title });
  }

  function withDetails(list) {
    const titleKey = root.Movies ? root.Movies.titleKey : (t => t);
    return list.map(m => {
      const d = details[m.id];
      // Joined while the title is what was looked up, or the display title the app showed and saved.
      if (!d || (d.forTitle !== titleKey(m.title) && !(d.title && titleKey(d.title) === titleKey(m.title)))) return m;
      if ((d.forImdb || '') !== (m.imdb || '') && !(m.imdb && m.imdb === d.imdbId)) {
        // You picked one of the films Claude suggested: show it until Claude looks it up properly.
        const c = m.imdb && (d.candidates || []).find(x => x.imdbId === m.imdb);
        return c ? properlyCased(Object.assign({}, m, { info: Object.assign({}, c, { status: 'chosen' }) })) : m;
      }
      const info = Object.assign({}, d);
      delete info.forTitle; delete info.forImdb;
      return properlyCased(Object.assign({}, m, { info }));
    });
  }

  async function loadDetails() {
    try {
      const res = await fetch('data/details.json', { cache: 'no-cache' });
      if (!res.ok) return;
      const data = await res.json();
      details = (data && data.films) || {};
      Store.movies = withDetails(rawMovies);
      if (Store.ready) emit('movies');
    } catch (e) { /* no details published yet */ }
  }

  function emit(what) { listeners.forEach(fn => fn(what)); }

  function withDefaults(s) {
    s = s || {};
    return Object.assign({}, DEFAULT_SETTINGS, s, {
      prices: Object.assign({}, DEFAULT_SETTINGS.prices, s.prices),
      extras: Object.assign({}, DEFAULT_SETTINGS.extras, s.extras)
    });
  }

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  /* ---------- start-up ---------- */
  async function init() {
    const claude = root.claude && typeof root.claude.use === 'function' ? root.claude : null;
    if (claude) {
      const [d, dl, user, cm] = await Promise.all([claude.use('db'), claude.use('downloads'), claude.use('user'), claude.use('comments')]);
      downloads = dl;
      comments = cm;
      if (d) {
        db = d;
        Store.mode = 'claude';
        if (user) {
          const canWrite = await user.can('data.write');
          Store.readOnly = canWrite === false;
        }
        subscribe();
        loadDetails();
        return;
      }
    }
    if (/^https?:$/.test(location.protocol) && await loadPublished()) return;
    loadLocal();
  }

  function subscribe() {
    let confirmed = false;
    Store.stale = true;
    const timer = setTimeout(() => { if (!confirmed) { Store.ready = true; emit('stale'); } }, 10000);
    const settle = (meta) => {
      if (!meta.fromCache && !confirmed) {
        confirmed = true;
        clearTimeout(timer);
        Store.stale = false;
      }
    };
    db.collection(MOVIES).onSnapshot(snap => {
      settle(snap.metadata);
      rawMovies = snap.docs.map(d => Object.assign({}, d.data(), { id: d.id }));
      Store.movies = withDetails(rawMovies);
      Store.ready = true;
      emit('movies');
    }, err => {
      clearTimeout(timer);
      Store.ready = true;
      Store.stale = false;
      Store.error = err && err.code;
      emit('error');
    });
    db.collection(RECHECK).onSnapshot(snap => {
      Store.rechecks = new Set(snap.docs.map(d => d.id));
      if (Store.ready) emit('movies');
    }, () => {});
    db.doc(SETTINGS_DOC).onSnapshot(snap => {
      Store.settings = withDefaults(snap.exists ? clone(snap.data()) : null);
      emit('settings');
    }, () => {});
  }

  async function loadPublished() {
    try {
      const res = await fetch('data/movies.json', { cache: 'no-cache' });
      if (!res.ok) return false;
      const data = await res.json();
      if (!data || !Array.isArray(data.movies)) return false;
      Store.mode = 'published';
      Store.readOnly = true;
      Store.movies = data.movies.map(properlyCased);
      Store.settings = withDefaults(data.settings);
      Store.publishedAt = data.exportedAt || '';
      Store.ready = true;
      emit('movies');
      return true;
    } catch (e) {
      return false;
    }
  }

  function loadLocal() {
    Store.mode = 'local';
    try {
      const raw = JSON.parse(localStorage.getItem(LOCAL_KEY) || '{}');
      Store.movies = Array.isArray(raw.movies) ? raw.movies.map(properlyCased) : [];
      Store.settings = withDefaults(raw.settings);
    } catch (e) { /* storage unavailable: start empty */ }
    Store.ready = true;
    emit('movies');
  }

  function saveLocal() {
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify({ movies: Store.movies, settings: Store.settings }));
    } catch (e) {
      throw new Error('Could not save: browser storage is full or blocked.');
    }
  }

  /* ---------- writes ---------- */
  function guard() {
    if (Store.readOnly) throw new Error('This copy is read-only.');
  }

  // One database call, retried briefly when the platform asks us to slow down.
  async function withRetry(fn) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn();
      } catch (e) {
        const code = e && e.code;
        if ((code === 'resource_exhausted' || code === 'unavailable') && attempt < 5) {
          await new Promise(r => setTimeout(r, 500 * Math.pow(2, attempt) + Math.random() * 300));
          continue;
        }
        throw new Error(describe(e));
      }
    }
  }

  function describe(e) {
    const code = e && e.code;
    if (code === 'quota_exceeded') return 'The artifact’s storage is full: ' + (e.message || '');
    if (code === 'invalid_argument') return 'You don’t have permission to change these films.';
    if (code === 'revoked') return 'Access to this artifact’s data has ended. Reload to try again.';
    return (e && e.message) || 'Saving failed. Please try again.';
  }

  async function saveMovie(m) {
    guard();
    m = clone(m);
    if (Store.mode === 'claude') { delete m.info; return withRetry(() => db.collection(MOVIES).doc(m.id).set(m)); }
    const i = Store.movies.findIndex(x => x.id === m.id);
    if (i >= 0) Store.movies[i] = m; else Store.movies.push(m);
    saveLocal();
    emit('movies');
  }

  /* Note films for Claude to look up again at its next look-up (claude mode only). */
  async function requestRecheck(movies) {
    guard();
    if (Store.mode !== 'claude') throw new Error('Looking films up again works in the Claude artifact.');
    const at = new Date().toISOString();
    for (const m of movies) {
      await withRetry(() => db.collection(RECHECK).doc(m.id).set({ title: m.title, date: m.date, requestedAt: at }));
    }
  }

  /*
   * Send Claude a request as a comment on the artifact, which wakes a Claude Code session that
   * is watching it. Resolves 'sent', or why not: 'unavailable' (no comments here), 'no_session'
   * (no Claude session can receive it now), 'consent' (you didn't allow it) or 'failed'.
   */
  async function askClaude(text, anchorEl) {
    if (!comments || typeof comments.sendToClaude !== 'function') return 'unavailable';
    try {
      const can = await comments.canSendToClaude();
      if (can !== 'available') return can === 'no_session' ? 'no_session' : 'unavailable';
      const anchor = await comments.anchorFor(anchorEl);
      await comments.sendToClaude({ anchor, text });
      return 'sent';
    } catch (e) {
      const code = e && e.code;
      if (code === 'consent_required') return 'consent';
      if (code === 'claude_unavailable') return 'no_session';
      return 'failed';
    }
  }

  async function deleteMovie(id) {
    guard();
    if (Store.mode === 'claude') return withRetry(() => db.collection(MOVIES).doc(id).delete());
    Store.movies = Store.movies.filter(x => x.id !== id);
    saveLocal();
    emit('movies');
  }

  async function saveSettings(s) {
    guard();
    s = clone(s);
    if (Store.mode === 'claude') return withRetry(() => db.doc(SETTINGS_DOC).set(s));
    Store.settings = withDefaults(s);
    saveLocal();
    emit('settings');
  }

  async function addMany(movies, progress) {
    guard();
    if (Store.mode !== 'claude') {
      Store.movies = Store.movies.concat(clone(movies));
      saveLocal();
      emit('movies');
      return;
    }
    for (let i = 0; i < movies.length; i++) {
      const m = clone(movies[i]);
      delete m.info; // details live in data/details.json, not the database
      await withRetry(() => db.collection(MOVIES).doc(m.id).set(m));
      if (progress) progress(i + 1, movies.length);
    }
  }

  async function deleteAll(progress) {
    guard();
    if (Store.mode !== 'claude') {
      Store.movies = [];
      saveLocal();
      emit('movies');
      return;
    }
    const ids = Store.movies.map(m => m.id);
    for (let i = 0; i < ids.length; i++) {
      await withRetry(() => db.collection(MOVIES).doc(ids[i]).delete());
      if (progress) progress(i + 1, ids.length);
    }
  }

  async function replaceAll(movies, progress) {
    await deleteAll(progress && ((n, t) => progress(n, t, 'Removing old films')));
    await addMany(movies, progress && ((n, t) => progress(n, t, 'Saving films')));
  }

  /* The published snapshot format: what data/movies.json holds on GitHub Pages. */
  function snapshot() {
    const movies = Store.movies.slice().sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: Store.settings,
      movies
    };
  }

  /* Offer a file to the viewer. Returns true if saved. */
  async function download(filename, text, mime) {
    if (downloads) {
      try {
        await downloads.save({ filename, data: text });
        return true;
      } catch (e) {
        if (e && e.code === 'declined') return false;
        throw new Error('Download unavailable here (' + ((e && e.code) || 'error') + '). Use Copy instead.');
      }
    }
    if (Store.mode === 'claude') throw new Error('Downloads aren’t available here. Use Copy instead.');
    const blob = new Blob([text], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
    return true;
  }

  root.Store = Store;
})(this);
