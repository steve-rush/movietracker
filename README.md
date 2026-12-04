# Movie Tracker

Track the films you see at the cinema (built around a Cineworld Unlimited card), the ticket
details for each one, and statistics about your viewing.

No install, no build, no server: open `index.html` in a browser.

## Features

- **Log a film**: title, date, showtime, format (Standard, IMAX, IMAX 3D, 4DX, ScreenX,
  SuperScreen, Unlimited Screening, Event), screen, seat, a 1–5 star rating and notes.
  Screens and seats you use often are suggested as you type, and picking IMAX/4DX/ScreenX
  fills in the screen.
- **Films**: searchable, sortable list with year and format filters. Edit or delete any entry.
- **Stats** (all time or by year):
  - films seen, different films, average per month, favourite seat and day, share of
    premium formats, days since your last visit
  - how much the Unlimited card has saved you compared with paying for tickets
  - films per year or per month, and a year × month heatmap
  - format, screen, seat and row breakdowns, and day of the week
  - records: busiest month, week and day, longest daily streak, longest gap
  - films seen more than once, and your top-rated films
- **Data**: import CSV, export CSV, and set the Unlimited fee and ticket prices.

## Getting started with the existing spreadsheet

1. Open `index.html`.
2. Go to **Data → Choose CSV file…** and pick `data/cineworld_movies.csv` (or a fresh export
   from your spreadsheet).
3. Under **Unlimited card value**, enter your monthly fee and check the ticket prices.

The importer accepts the original columns (`Movie, Date, Type, Screen, Seat, Month, Year`;
Month and Year are worked out from Date) and this app's own export, which adds
`Time, Rating, Notes`. When importing it:

- reads Excel's Windows-1252 encoding as well as UTF-8
- removes ticket-type tags from titles, such as `(IMAX)`, `(IMAX 3-D)`, `(2D)`, `(SS)` and
  `: Unlimited Screening`, and records them as the format instead
- normalises type spellings (`Imax`, `IMAX3D`, `Screening `…) and treats `unknown` as blank
- skips blank rows and the same film logged twice on the same day
- flags dates that are well before earlier rows, which usually means a mistyped year

## Where data lives

Films are saved in your browser's local storage, on that device and browser only. Use
**Data → Download CSV** to back up or to move to another device, then import the file there.

## Development

Plain HTML, CSS and JavaScript with no dependencies.

```
index.html        page and views
css/styles.css    styles, light and dark themes
js/csv.js         CSV parse/write and file decoding
js/movies.js      record cleaning, import/export
js/stats.js       statistics (pure functions)
js/charts.js      bar, column and heatmap builders
js/app.js         UI, storage and routing
tests/            Node tests (npm test)
```

Run the tests with Node 18 or later:

```bash
npm test
```
