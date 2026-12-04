'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../tools/match.js');
const Movies = require('../js/movies.js');

const r = (id, title, date, votes, popularity) =>
  ({ id, title, original_title: title, release_date: date, vote_count: votes, popularity: popularity || votes / 100 });

test('prepare: anniversaries, re-releases and year hints', () => {
  assert.deepEqual(M.prepare('Fight club 25th anniversary', '2024-03-15'), { query: 'Fight club', year: 1999, reissue: true });
  assert.deepEqual(M.prepare('Dune (2021) rerelease', '2024-02-29'), { query: 'Dune', year: 2021, reissue: true });
  assert.deepEqual(M.prepare('Training day 4k restoration', '2023-08-29'), { query: 'Training day', year: null, reissue: true });
  assert.equal(M.prepare('Lotr the two towers', '2023-09-23').query, 'The Lord of the Rings the two towers');
  assert.equal(M.prepare('Hustlers!', '2019-09-14').query, 'Hustlers');
});

test('similarity ignores small words and spots shortened titles', () => {
  assert.equal(M.similarity('The Lord of the Rings fellowship of the ring', 'The Lord of the Rings: The Fellowship of the Ring'), 1);
  assert.ok(M.similarity("Miss Peregrine's Home For", "Miss Peregrine's Home for Peculiar Children") >= 0.85);
  assert.ok(M.similarity('Tenant', 'Tenet') < 0.99);
});

test('rank prefers the release around the viewing date, and confident accepts it', () => {
  const film = { title: 'Dune', date: '2021-10-18' };
  const hints = M.prepare(film.title, film.date);
  const ranked = M.rank([r(841, 'Dune', '1984-12-14', 3000), r(438631, 'Dune', '2021-09-15', 12000)], film, hints);
  assert.equal(ranked[0].result.id, 438631);
  assert.equal(M.confident(ranked, hints), true);
});

test('confident: obscure exact titles and typos go to review', () => {
  const film = { title: 'Tenant', date: '2020-08-29' };
  const hints = M.prepare(film.title, film.date);
  const ranked = M.rank([r(772823, 'Tenant', '2018-05-01', 2), r(577922, 'Tenet', '2020-08-22', 9000)], film, hints);
  assert.equal(M.confident(ranked, hints), false);
});

test('confident: an old classic seen again is accepted when no new film shares its title', () => {
  const film = { title: 'Trainspotting', date: '2024-05-28' };
  const hints = M.prepare(film.title, film.date);
  const ranked = M.rank([r(627, 'Trainspotting', '1996-02-23', 9000)], film, hints);
  assert.equal(M.confident(ranked, hints), true);
});

test('IMDb links and details survive the log form, CSV and snapshots', () => {
  assert.equal(Movies.imdbIdFrom('https://www.imdb.com/title/tt0137523/?ref_=nv'), 'tt0137523');
  assert.equal(Movies.imdbIdFrom('nope'), '');
  const info = { status: 'matched', tmdbId: 550, imdbId: 'tt0137523', posterFile: 'posters/t550.jpg' };
  const m = Movies.makeMovie({ title: 'Fight Club', date: '2024-03-15', imdb: 'tt0137523', info });
  assert.equal(m.imdb, 'tt0137523');
  assert.deepEqual(m.info, info);
  const snap = JSON.stringify({ version: 1, movies: [m] });
  const back = Movies.importJSON(snap, []).movies[0];
  assert.deepEqual(back.info, info);
  assert.equal(back.imdb, 'tt0137523');
  const csv = Movies.importCSV(Movies.exportCSV([m]), []).movies[0];
  assert.equal(csv.imdb, 'tt0137523');
});

test('displayTitle fixes typos, prefers the UK title nearest what was typed, keeps re-release tags', () => {
  assert.equal(M.displayTitle('Tenant', ['Tenet']), 'Tenet');
  assert.equal(M.displayTitle('Marry Supreme', ['Marty Supreme']), 'Marty Supreme');
  assert.equal(M.displayTitle('Lotr fellowship of the ring', ['The Lord of the Rings: The Fellowship of the Ring']),
    'The Lord of the Rings: The Fellowship of the Ring');
  assert.equal(M.displayTitle('Fight club 25th anniversary', ['Fight Club']), 'Fight Club (25th Anniversary)');
  assert.equal(M.displayTitle('Training day 4k restoration', ['Training Day']), 'Training Day (4K Restoration)');
  assert.equal(M.displayTitle('Dune (2021) rerelease', ['Dune']), 'Dune (Re-release)');
  assert.equal(M.displayTitle('The crow (2024)', ['The Crow']), 'The Crow (2024)');
  assert.equal(M.displayTitle('Le Mans \'66!', ['Ford v Ferrari', 'Le Mans \'66']), 'Le Mans \'66');
  assert.equal(M.displayTitle('A Simple Favour', ['A Simple Favor', 'A Simple Favour']), 'A Simple Favour');
  assert.equal(M.displayTitle('Anything', []), 'Anything');
  assert.deepEqual(M.ukTitles({ alternative_titles: { titles: [
    { iso_3166_1: 'GB', title: 'Transformers - The Movie', type: '' },
    { iso_3166_1: 'GB', title: 'Working title', type: 'working title' },
    { iso_3166_1: 'US', title: 'Elsewhere', type: '' }] } }), ['Transformers: The Movie']);
});
