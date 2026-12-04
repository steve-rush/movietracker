# Movie Tracker

Track the films you see at the cinema (built around a Cineworld Unlimited card), the ticket
details for each one, and statistics about your viewing.

It runs in three places:

| Where | Films are stored | Editing |
|---|---|---|
| **Claude artifact** (main copy) | the artifact's own database, in your Claude account, so they follow you to any device | yes |
| **GitHub Pages** | `data/movies.json`, a snapshot published from the artifact | read-only |
| `index.html` opened from disk | this browser's localStorage | yes |

## Features

- **Log a film**: title, date, showtime, format (Standard, IMAX, IMAX 3D, 4DX, ScreenX,
  SuperScreen, Unlimited Screening, Event), screen, seat, a 1–5 star rating and notes.
  Screen is a drop-down of the screens in your films, with "Other…" to add a new one. Seats you
  use often are suggested as you type, and picking IMAX/4DX/ScreenX fills in the screen.
- **Films**: searchable, sortable list with year and format filters. Edit or delete any entry.
- **Stats** (all time or by year):
  - films seen, different films, average per month, favourite seat and day, share of
    premium formats, days since your last visit
  - how much the Unlimited card has saved you compared with paying for tickets
  - films per year or per month, and a year × month heatmap
  - format, screen, seat and row breakdowns, and day of the week
  - records: busiest month, week and day, longest daily streak, longest gap
  - films seen more than once, and your top-rated films
- **Film details**: a poster thumbnail for each film, and a detail panel (click a film) with the
  plot, genres, runtime, director, cast, IMDb rating, a link to IMDb, and every time you've seen
  it. Details come from TMDB and IMDb's datasets, looked up by Claude Code (`tools/enrich.js`)
  because the artifact can't reach other sites: ask it to *"look up my new films"*. An optional
  IMDb link in the Log form picks the exact film. Once a film is matched, its title shows as the official (UK)
  title everywhere, with typos and capitalisation fixed and re-release tags kept. Films Claude couldn't match, or wasn't sure
  about, are flagged **Needs a match**: open one to pick from suggested films, or paste its IMDb
  link (also under *Wrong film?* for any matched film). In the artifact, **Look up again** (in a
  film's panel) and **Look up now** (for all waiting films) ask Claude Code to do the look-up,
  through a comment on the artifact. This product uses the TMDB API but is not
  endorsed or certified by TMDB.
- **Data**: import CSV or `movies.json`, export CSV, publish a snapshot for GitHub Pages, and set
  the Unlimited fee and ticket prices.

## The Claude artifact

The artifact holds the same app, and its database holds your films (imported from the original
Cineworld spreadsheet). Under **Data → Unlimited card value**, enter your monthly fee and check
the ticket prices.

Only you (and anyone you share the artifact with as an Editor) can change films. Viewers can
read them.

## Publishing to GitHub Pages

1. In the artifact, use **Data → Publish to GitHub Pages** to download or copy `movies.json`, or
   ask Claude Code to *"publish my movie data to GitHub Pages"*. Claude Code reads the artifact's
   database and commits the snapshot for you.
2. Commit the file as `data/movies.json` on `main`.
3. The workflow in `.github/workflows/pages.yml` publishes `index.html`, `css/`, `js/` and
   `data/movies.json`, and nothing else from the repository.

The first time, turn on Pages: **Settings → Pages → Source: GitHub Actions**. GitHub Pages
for a private repository needs a paid GitHub plan, and the published site is public.

The importer accepts the original columns (`Movie, Date, Type, Screen, Seat, Month, Year`;
Month and Year are worked out from Date) and this app's own export, which adds
`Time, Rating, Notes`. When importing it:

- reads Excel's Windows-1252 encoding as well as UTF-8
- removes ticket-type tags from titles, such as `(IMAX)`, `(IMAX 3-D)`, `(2D)`, `(SS)` and
  `: Unlimited Screening`, and records them as the format instead
- normalises type spellings (`Imax`, `IMAX3D`, `Screening `…) and treats `unknown` as blank
- skips blank rows and the same film logged twice on the same day
- flags dates that are well before earlier rows, which usually means a mistyped year

## Development

Plain HTML, CSS and JavaScript with no dependencies.

```
index.html        page and views
css/styles.css    styles, light and dark themes
js/csv.js         CSV parse/write and file decoding
js/movies.js      record cleaning, import/export
js/stats.js       statistics (pure functions)
js/charts.js      bar, column and heatmap builders
js/store.js       storage: Claude artifact database, published snapshot or localStorage
js/app.js         UI and routing
data/details.json film details for the artifact (made by tools/enrich.js)
tools/enrich.js   looks up film details from TMDB and IMDb (tools/match.js: matching)
.github/workflows/pages.yml   GitHub Pages deployment
tests/            Node tests (npm test)
```

Run the tests with Node 18 or later:

```bash
npm test
```
