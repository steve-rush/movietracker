#!/usr/bin/env node
/*
 * Look up details for films from TMDB, with IMDb ratings from IMDb's datasets.
 *
 *   NODE_USE_ENV_PROXY=1 node tools/enrich.js films.json out-dir [overrides.json] [--details data/details.json] [--force id,id]
 *
 * With --details, films whose entry there is current are skipped, and new results are merged
 * into that file (the artifact reads it; entries carry forTitle/forImdb so a renamed film is
 * looked up again; --force looks up the given film ids even when current, e.g. the ones in the
 * artifact's `recheck` collection). Films it can't match, or isn't sure about, keep up to 5 `candidates`
 * (full details, with posters) so the app can offer you a choice; picking one sets the
 * film's `imdb` field, which pins it at the next run.
 *
 * films.json   [{ id, title, date, imdb? }, ...]  (or a movies.json snapshot)
 * overrides    { "<film id>": <tmdb id> | "tt1234567" | null }  null = no match
 * Writes out-dir/enriched.json ({ id: info }), out-dir/review.md and
 * out-dir/posters/t<tmdbId>.jpg. The TMDB key is added by the network proxy;
 * set TMDB_TOKEN to send one yourself.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');
const { Readable } = require('stream');
const M = require('./match.js');

const API = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p/w185';
const RATINGS = 'https://datasets.imdbws.com/title.ratings.tsv.gz';

const argv = process.argv.slice(2);
const di = argv.indexOf('--details');
const detailsFile = di >= 0 ? argv.splice(di, 2)[1] : '';
const fi = argv.indexOf('--force');
const forceArg = fi >= 0 ? argv.splice(fi, 2)[1] : '';
const forceAll = forceArg === 'all';
const force = new Set(forceArg.split(',').map(s => s.trim()).filter(Boolean));
const [filmsFile, outDir, overridesFile] = argv;
if (!filmsFile || !outDir) {
  console.error('usage: node tools/enrich.js films.json out-dir [overrides.json]');
  process.exit(1);
}

const headers = { accept: 'application/json' };
if (process.env.TMDB_TOKEN) headers.authorization = 'Bearer ' + process.env.TMDB_TOKEN;

async function get(url, tries = 4) {
  for (let i = 0; ; i++) {
    const res = await fetch(url, { headers });
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status >= 500) && i < tries) {
      await sleep(1000 * (i + 1));
      continue;
    }
    throw new Error(res.status + ' for ' + url.replace(API, ''));
  }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) { const k = i++; await fn(items[k], k); }
  }));
}

function imdbId(s) {
  const m = String(s || '').match(/tt\d{6,10}/);
  return m ? m[0] : '';
}

const searchCache = new Map();
async function search(query, year) {
  const k = query.toLowerCase() + '|' + (year || '');
  if (!searchCache.has(k)) {
    const p = get(API + '/search/movie?include_adult=false&query=' + encodeURIComponent(query) +
      (year ? '&year=' + year : '')).then(d => d.results || []);
    searchCache.set(k, p);
  }
  return searchCache.get(k);
}

const detailCache = new Map();
function details(tmdbId) {
  if (!detailCache.has(tmdbId)) {
    detailCache.set(tmdbId, get(API + '/movie/' + tmdbId + '?append_to_response=credits,external_ids,alternative_titles'));
  }
  return detailCache.get(tmdbId);
}

async function findByImdb(tt) {
  const d = await get(API + '/find/' + tt + '?external_source=imdb_id');
  return (d.movie_results || [])[0] || null;
}

/* Work out the TMDB film for one viewing. */
const MAX_CANDIDATES = 5;

async function searchRanked(film, hints) {
  let results = await search(hints.query, hints.year);
  if (!results.length && hints.year) results = await search(hints.query);
  if (!results.length && hints.query.includes(':')) results = await search(hints.query.split(':')[0], hints.year);
  if (!results.length && /^the\s/i.test(hints.query)) results = await search(hints.query.replace(/^the\s+/i, ''), hints.year);
  return M.rank(results, film, hints);
}

async function match(film, override) {
  const hints = M.prepare(film.title, film.date);
  // "None of these": still offer the closest results, in case one is right after all.
  if (override === null) return { status: 'none', hints, candidates: (await searchRanked(film, hints)).slice(0, MAX_CANDIDATES) };
  if (typeof override === 'number') return { status: 'matched', tmdbId: override, hints, pinned: true };
  const tt = imdbId(override) || imdbId(film.imdb);
  if (tt) {
    const r = await findByImdb(tt);
    if (r) return { status: 'matched', tmdbId: r.id, hints, pinned: true };
  }
  const ranked = await searchRanked(film, hints);
  if (!ranked.length) return { status: 'none', hints, candidates: [] };
  return {
    status: M.confident(ranked, hints) ? 'matched' : 'review',
    tmdbId: ranked[0].result.id, hints, candidates: ranked.slice(0, MAX_CANDIDATES)
  };
}

async function loadRatings(wanted) {
  const out = new Map();
  if (!wanted.size) return out;
  const res = await fetch(RATINGS);
  if (!res.ok) throw new Error('IMDb ratings download failed: ' + res.status);
  const lines = readline.createInterface({ input: Readable.fromWeb(res.body).pipe(zlib.createGunzip()) });
  for await (const line of lines) {
    const tab = line.indexOf('\t');
    const id = line.slice(0, tab);
    if (wanted.has(id)) {
      const [, rating, votes] = line.split('\t');
      out.set(id, { rating: Number(rating), votes: Number(votes) });
    }
  }
  return out;
}

async function poster(tmdbId, posterPath, dir) {
  const file = path.join(dir, 't' + tmdbId + '.jpg');
  if (fs.existsSync(file)) return;
  const res = await fetch(IMG + posterPath);
  if (!res.ok) throw new Error('poster ' + res.status + ' for ' + posterPath);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

function needsChoice(status) { return status === 'none' || status === 'review'; }

/* The details kept for a TMDB film. */
function facts(d, ratings) {
  if (!d) return null;
  const tt = (d.external_ids && d.external_ids.imdb_id) || '';
  const r = ratings.get(tt);
  const crew = (d.credits && d.credits.crew) || [];
  return {
    tmdbId: d.id,
    imdbId: tt,
    matchedTitle: d.title,
    year: d.release_date ? Number(d.release_date.slice(0, 4)) : null,
    runtime: d.runtime || null,
    genres: (d.genres || []).map(g => g.name),
    director: crew.filter(c => c.job === 'Director').map(c => c.name).join(', '),
    cast: ((d.credits && d.credits.cast) || []).slice(0, 5).map(c => c.name),
    overview: d.overview || '',
    poster: d.poster_path || '',
    posterFile: d.poster_path ? 'posters/t' + d.id + '.jpg' : '',
    imdbRating: r ? r.rating : null,
    imdbVotes: r ? r.votes : null
  };
}

function describe(r) {
  return r.title + ' (' + (r.release_date || '????').slice(0, 4) + ', tmdb ' + r.id + ')';
}

async function main() {
  const raw = JSON.parse(fs.readFileSync(filmsFile, 'utf8'));
  let films = Array.isArray(raw) ? raw : raw.movies;
  const known = detailsFile && fs.existsSync(detailsFile) ? JSON.parse(fs.readFileSync(detailsFile, 'utf8')).films || {} : {};
  const current = f => {
    const k = known[f.id];
    // The app shows (and saves) the film's display title, so that counts as unchanged too.
    if (!k || (k.forTitle !== M.key0(f.title) && !(k.title && M.key0(k.title) === M.key0(f.title)))) return false;
    const tt = imdbId(f.imdb);
    if ((k.forImdb || '') !== tt && !(tt && tt === k.imdbId)) return false; // a link to the film it already has is fine
    return !needsChoice(k.status) || Array.isArray(k.candidates); // older entries had no suggestions
  };
  if (detailsFile) {
    if (forceAll) films.forEach(f => force.add(f.id));
    films = films.filter(f => force.has(f.id) || !current(f));
    console.error(films.length + ' films need details');
  }
  const overrides = overridesFile ? JSON.parse(fs.readFileSync(overridesFile, 'utf8')) : {};
  const posterDir = path.join(outDir, 'posters');
  fs.mkdirSync(posterDir, { recursive: true });

  const matches = new Array(films.length);
  let done = 0;
  await pool(films, 8, async (film, i) => {
    let ov = Object.prototype.hasOwnProperty.call(overrides, film.id) ? overrides[film.id] : undefined;
    // Forced, but nothing about the film changed: keep the film it was matched to and refresh its
    // details, so a match corrected by hand stays corrected. Unmatched films are searched afresh.
    if (ov === undefined && force.has(film.id) && current(film) && known[film.id].status === 'matched') ov = known[film.id].tmdbId;
    matches[i] = await match(film, ov);
    if (++done % 50 === 0) console.error('matched ' + done + '/' + films.length);
  });

  const ids = Array.from(new Set(matches.flatMap(m => [m.tmdbId].concat(
    needsChoice(m.status) ? (m.candidates || []).map(c => c.result.id) : [])).filter(Boolean)));
  const info = new Map();
  await pool(ids, 8, async id => { info.set(id, await details(id)); });

  const wanted = new Set(Array.from(info.values()).map(d => d.external_ids && d.external_ids.imdb_id).filter(Boolean));
  console.error('IMDb ratings for ' + wanted.size + ' films…');
  const ratings = await loadRatings(wanted);

  const withPosters = Array.from(info.values()).filter(d => d.poster_path);
  await pool(withPosters, 8, d => poster(d.id, d.poster_path, posterDir));

  const checkedAt = new Date().toISOString();
  const enriched = {};
  const review = [];
  films.forEach((film, i) => {
    const m = matches[i];
    // Suggestions for you to choose from; only films with an IMDb ID, since picking one sets `imdb`.
    const candidates = needsChoice(m.status)
      ? (m.candidates || []).map(c => facts(info.get(c.result.id), ratings)).filter(c => c && c.imdbId)
      : null;
    if (!m.tmdbId) {
      enriched[film.id] = { status: 'none', candidates: candidates || [], checkedAt };
      review.push('- **' + film.title + '** (' + film.date + ', ' + film.id + '): no match found' +
        (candidates && candidates.length ? '; suggestions: ' + candidates.map(c => c.matchedTitle + ' (' + c.year + ')').join(', ') : ''));
      return;
    }
    const d = info.get(m.tmdbId);
    enriched[film.id] = Object.assign({ status: m.status }, facts(d, ratings),
      m.status === 'matched' ? { title: M.displayTitle(film.title, [d.title].concat(M.ukTitles(d))) } : {},
      candidates ? { candidates } : {}, { checkedAt });
    if (m.status === 'review') {
      review.push('- **' + film.title + '** (' + film.date + ', ' + film.id + '): ' +
        m.candidates.map((c, k) => (k ? 'or ' : '→ ') + describe(c.result)).join(' '));
    }
  });

  fs.writeFileSync(path.join(outDir, 'enriched.json'), JSON.stringify(enriched, null, 1) + '\n');
  if (detailsFile) {
    films.forEach(f => { known[f.id] = Object.assign({ forTitle: M.key0(f.title), forImdb: imdbId(f.imdb) }, enriched[f.id]); });
    const sorted = {};
    Object.keys(known).sort().forEach(k => { sorted[k] = known[k]; });
    fs.writeFileSync(detailsFile, JSON.stringify({ version: 1, updatedAt: checkedAt, films: sorted }, null, 1) + '\n');
  }
  fs.writeFileSync(path.join(outDir, 'review.md'), '# Matches to check\n\n' + (review.join('\n') || 'None.') + '\n');
  const counts = Object.values(enriched).reduce((c, e) => (c[e.status] = (c[e.status] || 0) + 1, c), {});
  console.error('done: ' + JSON.stringify(counts) + ', ' + withPosters.length + ' posters');
}

main().catch(e => { console.error(e.message || e); process.exit(1); });
