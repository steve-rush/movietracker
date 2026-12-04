/*
 * Pure helpers for matching a logged film to a TMDB search result.
 * Used by tools/enrich.js and tested in tests/match.test.js.
 */
'use strict';

const Movies = require('../js/movies.js');

/* Turn a logged title into a search query, plus hints about it. */
function prepare(title, viewDate) {
  let q = Movies.cleanTitle(title);
  let year = null;
  let reissue = false;

  // Anniversary screenings, restorations and re-releases of older films.
  const re = /\s*[-:(]?\s*(?:(\d+)(?:st|nd|rd|th)\s+anniversary|4k restoration|re-?release)\)?\s*$/i;
  const r = q.match(re);
  if (r) {
    reissue = true;
    q = q.slice(0, r.index).trim();
    if (r[1] && viewDate) year = Number(viewDate.slice(0, 4)) - Number(r[1]);
  }

  const y = q.match(/\((\d{4})\)\s*$/);
  if (y) { year = Number(y[1]); q = q.slice(0, y.index).trim(); }

  q = q.replace(/!+$/, '').trim();
  q = q.replace(/^lotr\b/i, 'The Lord of the Rings');
  return { query: q, year, reissue };
}

function key(s) {
  // Loose key: ignore little words, so "Lord of the Rings Fellowship" matches "…: The Fellowship".
  return Movies.titleKey(String(s || '').replace(/!+$/, '').replace(/\b(the|a|an|of|and)\b/gi, ' '));
}

/* Levenshtein distance, for spotting typos such as "Tenant" for "Tenet". */
function distance(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

/* How alike two titles are, from 0 to 1. */
function similarity(a, b) {
  const ka = key(a), kb = key(b);
  if (!ka || !kb) return 0;
  if (ka === kb) return 1;
  const d = distance(ka, kb);
  const sim = 1 - d / Math.max(ka.length, kb.length);
  // A logged title that is the start of the real one ("Miss Peregrine's Home For").
  const prefix = kb.startsWith(ka) || ka.startsWith(kb) ? 0.85 : 0;
  return Math.max(sim, prefix);
}

/*
 * Score TMDB search results for a viewing. Returns candidates best first,
 * each { result, score, sim, gapYears }.
 */
function rank(results, film, hints) {
  const viewYear = Number(film.date.slice(0, 4));
  const viewDate = film.date;
  return (results || []).map(r => {
    const sim = Math.max(similarity(hints.query, r.title), similarity(hints.query, r.original_title));
    const rd = r.release_date || '';
    const ry = rd ? Number(rd.slice(0, 4)) : null;
    let score = sim * 10;
    let gapYears = null;
    if (ry) {
      gapYears = viewYear - ry;
      if (hints.year) score -= Math.abs(hints.year - ry) * 2;
      else if (rd > addDays(viewDate, 45)) score -= 8;         // released well after you saw it
      else if (!hints.reissue) score -= Math.min(4, Math.max(0, gapYears - 1)) * 1.5;
    } else {
      score -= 4;
    }
    score += Math.log10(1 + (r.popularity || 0)) * 0.8;
    score += Math.log10(1 + (r.vote_count || 0)) * 0.4;
    return { result: r, score, sim, gapYears };
  }).sort((a, b) => b.score - a.score);
}

/* Is the best candidate safe to accept without a person checking it? */
function confident(ranked, hints) {
  const best = ranked[0];
  if (!best || best.gapYears === null) return false;
  const votes = best.result.vote_count || 0;
  const recent = best.gapYears >= 0 && best.gapYears <= 2;
  // Obscure films are probably not what you saw, unless it is new and the title is exact.
  if (votes < 30 && !(recent && best.gapYears <= 1 && best.sim >= 0.99 && votes >= 3)) return false;
  const next = ranked[1];
  if (next && next.sim >= 0.99 && best.score - next.score < 2) return false;
  if (best.sim >= 0.99) {
    if (hints.year) return Number(best.result.release_date.slice(0, 4)) === hints.year;
    if (recent || hints.reissue) return true;
    // An older film seen again: fine when it is well known and no recent film shares the title.
    return best.gapYears > 2 && votes >= 1000 &&
      !ranked.some(c => c.sim >= 0.99 && c.gapYears !== null && c.gapYears >= 0 && c.gapYears <= 2);
  }
  // A shortened title ("Miss Peregrine's Home For") of a well-known new film.
  return best.sim >= 0.85 && recent && votes >= 500 && key(best.result.title).startsWith(key(hints.query));
}

function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/* The app's own title key (js/movies.js), used to tie details to a film's current title. */
const key0 = t => Movies.titleKey(t);

module.exports = { prepare, similarity, distance, rank, confident, key, key0 };
