const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const CSV = require('../js/csv.js');
const M = require('../js/movies.js');
const Stats = require('../js/stats.js');

test('CSV parses quoted fields with commas and escaped quotes', () => {
  const rows = CSV.parse('a,b\r\n"I, Tonya","say ""hi"""\n');
  assert.deepEqual(rows, [['a', 'b'], ['I, Tonya', 'say "hi"']]);
  assert.equal(CSV.stringify([['I, Tonya', 'x']]), '"I, Tonya",x\r\n');
});

test('decode falls back to Windows-1252 for Excel exports', () => {
  const bytes = Buffer.from([0x41, 0xa0, 0x42]); // "A<nbsp>B" in Latin-1, invalid UTF-8
  assert.equal(M.cleanText(CSV.decode(bytes)), 'A B');
});

test('dates: UK and ISO formats, invalid dates rejected', () => {
  assert.equal(M.parseDate('04/12/2026'), '2026-12-04');
  assert.equal(M.parseDate('2026-12-04'), '2026-12-04');
  assert.equal(M.parseDate('31/02/2026'), '');
  assert.equal(M.parseDate(''), '');
});

test('titles lose ticket-type decorations; formats are normalised', () => {
  assert.equal(M.cleanTitle('(IMAX 3-D) Avengers : ENDGAME'), 'Avengers: ENDGAME');
  assert.equal(M.cleanTitle('Knives Out : Unlimited Screening'), 'Knives Out');
  assert.equal(M.cleanTitle('The Last Jedi (2d)'), 'The Last Jedi');
  assert.equal(M.normaliseFormat('IMAX3D', ''), 'IMAX 3D');
  assert.equal(M.normaliseFormat('Imax', ''), 'IMAX');
  assert.equal(M.normaliseFormat('Screening ', ''), 'Unlimited Screening');
  assert.equal(M.normaliseFormat('Standard', 'Dark Waters : Unlimited Screening'), 'Unlimited Screening');
  assert.equal(M.titleKey('The Last Jedi (IMAX)'), M.titleKey('the last jedi (2d)'));
});

test('import handles the original spreadsheet layout', () => {
  const text = CSV.decode(fs.readFileSync(path.join(__dirname, 'fixtures', 'sample.csv')));
  const r = M.importCSV(text);
  assert.equal(r.movies.length, 9);
  assert.equal(r.duplicates, 1); // Avengers Infinity War logged twice on the same day
  assert.equal(r.skipped.length, 0); // blank 1900 padding rows ignored silently
  assert.deepEqual(r.warnings.map(w => w.line), [11]); // Saipan dated years before the rows above
  const sully = r.movies.find(m => m.title.startsWith('Sully'));
  assert.equal(sully.screen, '');
  assert.equal(sully.seat, '');
  const beasts = r.movies.find(m => m.title.startsWith('Fantastic'));
  assert.equal(beasts.title, 'Fantastic Beasts And where to find them');
  assert.equal(beasts.format, 'IMAX');
  assert.equal(r.movies.find(m => m.title === 'Dark Waters').format, 'Unlimited Screening');
  assert.equal(r.movies.find(m => m.title === 'Dune 2').format, 'IMAX');
  assert.equal(r.movies.find(m => m.title === 'I, Tonya').screen, 'Screen 4');

  // Merging the same file again adds nothing.
  assert.equal(M.importCSV(text, r.movies).movies.length, 0);
});

test('export round-trips through import', () => {
  const movies = [M.makeMovie({ title: 'I, Tonya', date: '25/02/2018', format: 'Standard', screen: 'Screen 4', seat: 'g10', rating: 4, notes: 'Great "fun"' })];
  const back = M.importCSV(M.exportCSV(movies)).movies[0];
  assert.equal(back.title, 'I, Tonya');
  assert.equal(back.date, '2018-02-25');
  assert.equal(back.seat, 'G10');
  assert.equal(back.rating, 4);
  assert.equal(back.notes, 'Great "fun"');
});

test('stats on a small set', () => {
  const mk = (title, date, format, seat) => M.makeMovie({ title, date, format, screen: 'Screen 1', seat });
  const movies = [
    mk('A', '01/01/2024', 'IMAX', 'H15'),
    mk('A', '02/01/2024', 'Standard', 'H15'),
    mk('B', '03/01/2024', 'Standard', 'G11'),
    mk('C', '01/03/2024', 'Standard', 'H15')
  ];
  const s = Stats.compute(movies, {
    today: '2024-03-31',
    settings: { monthlyFee: 20, prices: { Standard: 10, IMAX: 15 }, extras: { IMAX: 2 } }
  });
  assert.equal(s.total, 4);
  assert.equal(s.distinct, 3);
  assert.equal(s.favouriteSeat.label, 'H15');
  assert.equal(s.repeats[0].count, 2);
  assert.equal(s.records.longestStreak.days, 3);
  assert.equal(s.records.longestGap.days, 58);
  assert.equal(s.records.busiestMonth.month, '2024-01');
  assert.equal(s.months, 3);
  assert.equal(s.value.ticketValue, 45);
  assert.equal(s.value.spent, 62); // 3 months x £20 + £2 IMAX fee
  assert.equal(s.value.saved, -17);
  assert.equal(Stats.compute(movies, { today: '2024-03-31', year: '2023' }).total, 0);
});

test('movies.json snapshot imports, keeping settings', () => {
  const movies = [M.makeMovie({ title: 'Dune 2', date: '01/03/2024', format: 'IMAX', screen: 'IMAX', seat: 'K22', rating: 5 })];
  const text = JSON.stringify({ version: 1, exportedAt: '2024-03-02T00:00:00Z', settings: { monthlyFee: 20 }, movies });
  const r = M.importJSON(text, []);
  assert.equal(r.movies.length, 1);
  assert.equal(r.movies[0].format, 'IMAX');
  assert.equal(r.movies[0].rating, 5);
  assert.equal(r.settings.monthlyFee, 20);
  assert.equal(M.importJSON(text, r.movies).duplicates, 1);
});

test('month tooltips list the films, and Unlimited screenings are counted', () => {
  const mk = (title, date, format) => M.makeMovie({ title, date, format: format || 'Standard' });
  const list = [mk('Dune', '2024-03-01'), mk('Wicked', '2024-03-20', 'Unlimited Screening'), mk('dune', '2024-03-10', 'IMAX'), mk('Barbie', '2024-04-02')];
  const s = Stats.compute(list, { today: '2024-05-01' });
  const row = s.heatmap.find(r => r.year === '2024');
  assert.equal(row.months[2], 3);
  assert.deepEqual(row.titles[2], ['Dune ×2', 'Wicked']);
  assert.deepEqual(row.titles[0], []);
  assert.equal(s.unlimitedScreenings, 1);
});

test('titles take their capitalisation from the official title, keeping your own words', () => {
  const p = M.properTitle;
  assert.equal(p('bohemian rhapsody', 'Bohemian Rhapsody'), 'Bohemian Rhapsody');
  assert.equal(p('All The Money In The World', 'All the Money in the World'), 'All the Money in the World');
  assert.equal(p('Spider-Man: INTO THE SPIDER-VERSE', 'Spider-Man: Into the Spider-Verse'), 'Spider-Man: Into the Spider-Verse');
  assert.equal(p('Fight club 25th anniversary', 'Fight Club'), 'Fight Club 25th Anniversary');
  assert.equal(p('Training day 4k restoration', 'Training Day'), 'Training Day 4K Restoration');
  assert.equal(p('PIRATES OF THE CARIBBEAN: SALAZAR\'S REVENGE', 'Pirates of the Caribbean: Dead Men Tell No Tales'),
    'Pirates of the Caribbean: Salazar\'s Revenge');
  assert.equal(p('Snake eyes: GI Joe origins', 'Snake Eyes: G.I. Joe Origins'), 'Snake Eyes: GI Joe Origins');
  assert.equal(p('Ella Mccay', 'Ella McCay'), 'Ella McCay');
  assert.equal(p('the Hitman\'s Bodyguard', 'The Hitman\'s Bodyguard'), 'The Hitman\'s Bodyguard');
  assert.equal(p('Star trek iv: the voyage home', 'Star Trek IV: The Voyage Home'), 'Star Trek IV: The Voyage Home');
  assert.equal(M.titleKey(p('the batman', 'The Batman')), M.titleKey('the batman')); // details stay joined
  assert.equal(p('Dune', ''), 'Dune');
});
