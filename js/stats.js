/* Statistics over a list of movie records. Pure functions, no DOM. */
(function (root) {
  'use strict';

  const Movies = root.Movies || (typeof require !== 'undefined' ? require('./movies.js') : null);

  const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const DAY = 86400000;

  function countBy(items, keyFn) {
    const map = new Map();
    items.forEach(it => {
      const k = keyFn(it);
      if (k === '' || k === null || k === undefined) return;
      map.set(k, (map.get(k) || 0) + 1);
    });
    return map;
  }

  function ranked(map, limit) {
    const out = Array.from(map, ([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || String(a.label).localeCompare(String(b.label), undefined, { numeric: true }));
    return limit ? out.slice(0, limit) : out;
  }

  function weekdayIndex(iso) {
    return (new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7; // Monday = 0
  }

  function weekStart(iso) {
    const t = Date.parse(iso + 'T00:00:00Z');
    return new Date(t - weekdayIndex(iso) * DAY).toISOString().slice(0, 10);
  }

  function monthsInclusive(fromISO, toISO) {
    const [fy, fm] = fromISO.split('-').map(Number);
    const [ty, tm] = toISO.split('-').map(Number);
    return Math.max(0, (ty - fy) * 12 + (tm - fm) + 1);
  }

  /* Repeat viewings across the whole history (same film, any format). */
  function repeats(movies) {
    const groups = new Map();
    Movies.sortByDate(movies).forEach(m => {
      const k = Movies.titleKey(m.title);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(m);
    });
    return Array.from(groups.values())
      .filter(g => g.length > 1)
      .map(g => ({ title: g[0].title, count: g.length, viewings: g.map(m => ({ date: m.date, format: m.format })) }))
      .sort((a, b) => b.count - a.count || (a.viewings[0].date < b.viewings[0].date ? 1 : -1));
  }

  function records(sorted) {
    const r = { longestGap: null, longestStreak: null, busiestDay: null, busiestWeek: null, busiestMonth: null };
    if (!sorted.length) return r;

    for (let i = 1; i < sorted.length; i++) {
      const days = Movies.daysBetween(sorted[i - 1].date, sorted[i].date);
      if (!r.longestGap || days > r.longestGap.days) {
        r.longestGap = { days, from: sorted[i - 1], to: sorted[i] };
      }
    }

    // Consecutive days with at least one film.
    const days = Array.from(new Set(sorted.map(m => m.date)));
    let start = 0;
    for (let i = 1; i <= days.length; i++) {
      if (i === days.length || Movies.daysBetween(days[i - 1], days[i]) !== 1) {
        const len = i - start;
        if (!r.longestStreak || len > r.longestStreak.days) {
          r.longestStreak = { days: len, from: days[start], to: days[i - 1] };
        }
        start = i;
      }
    }

    const top = (map) => ranked(map, 1)[0];
    const day = top(countBy(sorted, m => m.date));
    r.busiestDay = { date: day.label, count: day.count };
    const week = top(countBy(sorted, m => weekStart(m.date)));
    r.busiestWeek = { weekOf: week.label, count: week.count };
    const month = top(countBy(sorted, m => m.date.slice(0, 7)));
    r.busiestMonth = { month: month.label, count: month.count };
    return r;
  }

  /*
   * Unlimited card value. settings = { monthlyFee, prices: {format: fullPrice}, extras: {format: amountPaid} }.
   * Months counted are those from the first film (or the start of the chosen year) to the last film
   * or today, whichever is later.
   */
  function value(movies, allMovies, settings, opts) {
    if (!settings || !(settings.monthlyFee > 0) || !movies.length) return null;
    const allSorted = Movies.sortByDate(allMovies);
    const memberFrom = settings.memberSince || allSorted[0].date;
    let from = memberFrom;
    let to = opts.today;
    if (opts.year) {
      const ys = opts.year + '-01-01';
      const ye = opts.year + '-12-31';
      if (ys > from) from = ys;
      if (ye < to) to = ye;
    }
    const months = monthsInclusive(from, to);
    const prices = settings.prices || {};
    const extras = settings.extras || {};
    let ticketValue = 0;
    let extrasPaid = 0;
    movies.forEach(m => {
      ticketValue += Number(prices[m.format] ?? prices.Standard ?? 0);
      extrasPaid += Number(extras[m.format] ?? 0);
    });
    const fees = months * settings.monthlyFee;
    const spent = fees + extrasPaid;
    return {
      months, fees, extrasPaid, spent, ticketValue,
      saved: ticketValue - spent,
      costPerFilm: spent / movies.length,
      breakEvenFilms: Math.ceil(settings.monthlyFee / Math.max(0.01, Number(prices.Standard || 0)))
    };
  }

  function compute(allMovies, opts) {
    opts = opts || {};
    const today = opts.today || new Date().toISOString().slice(0, 10);
    const year = opts.year ? String(opts.year) : '';
    const movies = year ? allMovies.filter(m => m.date.startsWith(year + '-')) : allMovies.slice();
    const sorted = Movies.sortByDate(movies);
    const allSorted = Movies.sortByDate(allMovies);

    const s = {
      year, today,
      total: movies.length,
      distinct: new Set(movies.map(m => Movies.titleKey(m.title))).size,
      first: sorted[0] || null,
      last: sorted[sorted.length - 1] || null,
      years: Array.from(new Set(allSorted.map(m => m.date.slice(0, 4)))).sort()
    };
    if (!movies.length) return s;

    // Per-month rate over the active span.
    const spanFrom = year ? (year + '-01-01' > allSorted[0].date ? year + '-01-01' : allSorted[0].date) : sorted[0].date;
    const spanTo = year && year < today.slice(0, 4) ? year + '-12-31' : today;
    s.months = monthsInclusive(spanFrom, spanTo);
    s.perMonth = movies.length / Math.max(1, s.months);
    s.daysSinceLast = Movies.daysBetween(allSorted[allSorted.length - 1].date, today);

    s.perYear = s.years.map(y => ({ label: y, count: allMovies.filter(m => m.date.startsWith(y + '-')).length }));

    s.heatmap = s.years.map(y => {
      const inMonth = Movies.MONTHS.map((_, i) => {
        const key = y + '-' + String(i + 1).padStart(2, '0');
        return allSorted.filter(m => m.date.startsWith(key));
      });
      return { year: y, months: inMonth.map(l => l.length), titles: inMonth.map(monthTitles) };
    });

    s.perMonthOfYear = Movies.MONTHS.map((name, i) => ({
      label: name.slice(0, 3),
      count: movies.filter(m => Number(m.date.slice(5, 7)) === i + 1).length
    }));

    s.byFormat = ranked(countBy(movies, m => m.format));
    s.unlimitedScreenings = movies.filter(m => m.format === 'Unlimited Screening').length;
    s.premiumShare = movies.filter(m => m.format !== 'Standard' && m.format !== 'Unlimited Screening').length / movies.length;
    s.byScreen = ranked(countBy(movies, m => m.screen));
    s.byRow = ranked(countBy(movies, m => Movies.seatRow(m.seat)))
      .sort((a, b) => a.label.length - b.label.length || a.label.localeCompare(b.label));
    s.topSeats = ranked(countBy(movies, m => m.seat), 8);
    s.favouriteSeat = s.topSeats[0] || null;
    s.byWeekday = WEEKDAYS.map((d, i) => ({ label: d.slice(0, 3), count: movies.filter(m => weekdayIndex(m.date) === i).length }));
    s.favouriteWeekday = WEEKDAYS[s.byWeekday.reduce((best, d, i, arr) => d.count > arr[best].count ? i : best, 0)];

    const rated = movies.filter(m => m.rating);
    s.rated = rated.length;
    s.avgRating = rated.length ? rated.reduce((t, m) => t + m.rating, 0) / rated.length : null;
    s.topRated = rated.slice().sort((a, b) => b.rating - a.rating || (a.date < b.date ? 1 : -1)).slice(0, 5);

    s.repeats = repeats(movies);
    s.records = records(sorted);
    s.value = value(movies, allMovies, opts.settings, { today, year });
    return s;
  }

  /* The films seen in a month, in date order, with repeat viewings counted ("Dune ×2"). */
  function monthTitles(list) {
    const seen = new Map();
    list.forEach(m => {
      const k = Movies.titleKey(m.title);
      if (seen.has(k)) seen.get(k).n++;
      else seen.set(k, { title: m.title, n: 1 });
    });
    return Array.from(seen.values()).map(t => t.n > 1 ? t.title + ' \u00d7' + t.n : t.title);
  }

  const Stats = { compute, monthTitles, repeats, records, value, weekdayIndex, weekStart, monthsInclusive, WEEKDAYS };
  if (typeof module !== 'undefined' && module.exports) module.exports = Stats;
  else root.Stats = Stats;
})(this);
