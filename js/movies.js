/* Movie records: cleaning, CSV import/export and helpers. */
(function (root) {
  'use strict';

  const CSV = root.CSV || (typeof require !== 'undefined' ? require('./csv.js') : null);

  const FORMATS = ['Standard', 'IMAX', 'IMAX 3D', '4DX', 'ScreenX', 'SuperScreen', 'Unlimited Screening', 'Event'];

  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'];

  function cleanText(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/[ �]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function isUnknown(s) {
    return !s || /^(unknown|n\/?a|-|\?)$/i.test(s);
  }

  /* Map the many spellings of a ticket type onto a canonical format. */
  function normaliseFormat(type, title) {
    const t = cleanText(type).toLowerCase().replace(/[\s_-]/g, '');
    const ti = cleanText(title).toLowerCase();
    let f;
    if (t === 'imax3d' || t === 'imax3-d') f = 'IMAX 3D';
    else if (t === 'imax') f = 'IMAX';
    else if (t === '4dx') f = '4DX';
    else if (t === 'screenx') f = 'ScreenX';
    else if (t === 'superscreen' || t === 'ss') f = 'SuperScreen';
    else if (t === 'screening' || t === 'unlimitedscreening' || t === 'secretscreening') f = 'Unlimited Screening';
    else if (t === 'event') f = 'Event';
    else if (t === 'standard' || t === '2d' || t === '') f = 'Standard';
    else f = cleanText(type);

    // The title sometimes carries a better hint than the type column.
    if (f === 'Standard') {
      if (/unlimited screening/.test(ti)) f = 'Unlimited Screening';
      else if (/\(imax 3-?d\)/.test(ti)) f = 'IMAX 3D';
      else if (/\(imax\)/.test(ti)) f = 'IMAX';
      else if (/^\(ss\)/.test(ti)) f = 'SuperScreen';
    }
    return f;
  }

  /* Strip ticket-type decorations Cineworld adds to titles: (IMAX), (IMAX 3-D), (2D), (SS), ": Unlimited Screening". */
  function cleanTitle(title) {
    let t = cleanText(title);
    t = t.replace(/\((imax 3-?d|imax|2d|3d|ss|screening)\)/gi, ' ');
    t = t.replace(/\s*:\s*unlimited screening!?\s*$/i, '');
    t = t.replace(/\s+:\s*/g, ': ').replace(/\s+/g, ' ').trim();
    return t;
  }

  /* Key used to spot the same film seen more than once. */
  function titleKey(title) {
    return cleanTitle(title).toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/^the\s+/, '')
      .replace(/[^a-z0-9]+/g, '');
  }

  function normaliseScreen(screen, format) {
    const s = cleanText(screen);
    if (isUnknown(s)) return '';
    if (/^imax$/i.test(s)) return 'IMAX';
    if (/^4dx$/i.test(s)) return '4DX';
    if (/^screenx$/i.test(s)) return 'ScreenX';
    if (/^superscreen$/i.test(s)) return 'SuperScreen';
    const m = s.match(/^screen\s*(\d+)$/i);
    if (m) return 'Screen ' + Number(m[1]);
    return s;
  }

  function normaliseSeat(seat) {
    const s = cleanText(seat).toUpperCase().replace(/\s+/g, '');
    return isUnknown(s) ? '' : s;
  }

  function seatRow(seat) {
    const m = String(seat || '').match(/^([A-Z]+)/);
    return m ? m[1] : '';
  }

  /* Accepts dd/mm/yyyy (also with - or .) and yyyy-mm-dd. Returns ISO yyyy-mm-dd or ''. */
  function parseDate(s) {
    s = cleanText(s);
    let y, m, d, match;
    if ((match = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) {
      [, y, m, d] = match;
    } else if ((match = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/))) {
      [, d, m, y] = match;
      if (y.length === 2) y = '20' + y;
    } else {
      return '';
    }
    y = Number(y); m = Number(m); d = Number(d);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return '';
    return toISO(dt);
  }

  function toISO(dt) {
    return dt.getUTCFullYear() + '-' + String(dt.getUTCMonth() + 1).padStart(2, '0') + '-' +
      String(dt.getUTCDate()).padStart(2, '0');
  }

  function formatDateUK(iso) {
    const [y, m, d] = iso.split('-');
    return d + '/' + m + '/' + y;
  }

  /* An IMDb title ID (tt1234567) from an ID or an IMDb link, or ''. */
  function imdbIdFrom(s) {
    const m = String(s || '').match(/\btt\d{6,10}\b/);
    return m ? m[0] : '';
  }

  /*
   * The title as typed, with its capitalisation corrected from the film's official title (from
   * TMDB): each word found in the official title takes its casing there; other words you added
   * ("25th anniversary") stay, title-cased if you typed them all in lower or upper case.
   */
  const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'vs', 'v']);
  const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;
  function properTitle(typed, official) {
    typed = cleanText(typed || '');
    if (!typed || !official) return typed;
    const key = w => w.toLowerCase().replace(/’/g, "'");
    // Official casing per word; a word's casing later in the title wins over its first-word form.
    const casing = new Map();
    (official.match(WORD) || []).forEach((w, i) => { if (!casing.has(key(w)) || i > 0) casing.set(key(w), w.replace(/’/g, "'")); });
    const letters = typed.replace(/[^\p{L}]/gu, '');
    const shouting = letters.length > 3 && letters === letters.toUpperCase();
    let i = 0;
    return typed.replace(WORD, w => {
      const first = i++ === 0;
      let fixed = casing.get(key(w));
      if (fixed !== undefined) fixed = w.replace(/./gu, (ch, k) => fixed.charAt(k) || ch); // keep your apostrophe style
      else {
        const lower = w === w.toLowerCase(), upper = w === w.toUpperCase();
        if (!lower && !(upper && shouting)) return w;   // cased on purpose (GI, McCay, IMAX)
        if (/\d/.test(w) && !/^\d+(st|nd|rd|th)$/i.test(w)) fixed = w.toUpperCase();   // 4k -> 4K
        else if (/^\d/.test(w)) fixed = w.toLowerCase();                                  // 25th
        else if (!first && SMALL_WORDS.has(key(w))) fixed = w.toLowerCase();
        else fixed = w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
      }
      return first ? fixed.charAt(0).toUpperCase() + fixed.slice(1) : fixed;
    });
  }

  function newId() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    return 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  /* Build a clean record from loose input (form fields or a CSV row). */
  function makeMovie(input) {
    const rawTitle = input.title || '';
    const rating = Number(input.rating);
    return {  // film details looked up by Claude (tools/enrich.js) travel in `info`
      id: input.id || newId(),
      title: cleanTitle(rawTitle),
      date: parseDate(input.date) || '',
      format: normaliseFormat(input.format, rawTitle),
      screen: normaliseScreen(input.screen),
      seat: normaliseSeat(input.seat),
      time: cleanText(input.time || ''),
      rating: rating >= 1 && rating <= 5 ? Math.round(rating) : null,
      notes: cleanText(input.notes || ''),
      imdb: imdbIdFrom(input.imdb),
      ...(input.info && typeof input.info === 'object' ? { info: input.info } : {})
    };
  }

  function sameViewing(a, b) {
    return a.date === b.date && titleKey(a.title) === titleKey(b.title);
  }

  function pick(row, names) {
    for (const n of names) {
      const k = Object.keys(row).find(h => h.toLowerCase() === n);
      if (k !== undefined && row[k] !== undefined) return row[k];
    }
    return '';
  }

  /*
   * Import CSV text. Accepts the original spreadsheet layout
   * (Movie,Date,Type,Screen,Seat,Month,Year) and this app's export (adds Time,Rating,Notes).
   * Month/Year columns are ignored: they are derived from Date.
   */
  function importCSV(text, existing) {
    return importRows(CSV.parseObjects(text), existing);
  }

  /* Import a movies.json snapshot (this app's GitHub Pages format) or a bare array of records. */
  function importJSON(text, existing) {
    const data = JSON.parse(text);
    const list = Array.isArray(data) ? data : (data && data.movies) || [];
    const rows = list.map(m => ({
      Movie: m.title, Date: m.date, Type: m.format, Screen: m.screen, Seat: m.seat,
      Time: m.time, Rating: m.rating, Notes: m.notes, IMDb: m.imdb, info: m.info
    }));
    const result = importRows(rows, existing);
    result.settings = !Array.isArray(data) && data ? data.settings : undefined;
    return result;
  }

  function importRows(rows, existing) {
    existing = existing || [];
    const movies = [];
    const skipped = [];
    const warnings = [];
    let duplicates = 0;
    let latest = ''; // latest date seen so far, to spot mistyped years

    rows.forEach((row, i) => {
      const line = i + 2; // 1-based, after the header
      const title = pick(row, ['movie', 'title', 'film']);
      const dateRaw = pick(row, ['date']);
      if (!cleanText(title)) {
        if (cleanText(String(dateRaw))) skipped.push({ line, reason: 'No movie title' });
        return; // blank padding rows are skipped silently
      }
      const m = makeMovie({
        title,
        date: dateRaw,
        format: pick(row, ['type', 'format']),
        screen: pick(row, ['screen']),
        seat: pick(row, ['seat']),
        time: pick(row, ['time']),
        rating: pick(row, ['rating']),
        notes: pick(row, ['notes']),
        imdb: pick(row, ['imdb']),
        info: row.info
      });
      if (!m.date) {
        skipped.push({ line, reason: 'Unreadable date "' + cleanText(dateRaw) + '" for ' + m.title });
        return;
      }
      if (movies.some(x => sameViewing(x, m)) || existing.some(x => sameViewing(x, m))) {
        duplicates++;
        return;
      }
      if (latest && daysBetween(m.date, latest) > 30) {
        warnings.push({
          line,
          id: m.id,
          message: m.title + ' is dated ' + formatDateUK(m.date) +
            ', well before earlier rows (' + formatDateUK(latest) + '). Is the year right?'
        });
      }
      if (m.date > latest) latest = m.date;
      movies.push(m);
    });

    return { movies, skipped, warnings, duplicates };
  }

  function daysBetween(a, b) {
    return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
  }

  function exportCSV(movies) {
    const header = ['Movie', 'Date', 'Type', 'Screen', 'Seat', 'Month', 'Year', 'Time', 'Rating', 'Notes', 'IMDb'];
    const rows = sortByDate(movies).map(m => {
      const [y, mo] = m.date.split('-');
      return [m.title, formatDateUK(m.date), m.format, m.screen, m.seat,
        MONTHS[Number(mo) - 1], y, m.time, m.rating || '', m.notes, m.imdb || (m.info && m.info.imdbId) || ''];
    });
    return CSV.stringify([header].concat(rows));
  }

  function sortByDate(movies, desc) {
    const out = movies.slice().sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
    return desc ? out.reverse() : out;
  }

  const Movies = {
    FORMATS, MONTHS, cleanText, cleanTitle, titleKey, normaliseFormat, normaliseScreen,
    normaliseSeat, seatRow, parseDate, toISO, formatDateUK, makeMovie, importCSV, importJSON, exportCSV,
    sortByDate, daysBetween, sameViewing, newId, imdbIdFrom, properTitle
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Movies;
  else root.Movies = Movies;
})(this);
