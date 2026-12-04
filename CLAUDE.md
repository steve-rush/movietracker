# Movie Tracker – notes for Claude

The live copy of the films is in a Claude artifact's database, not in this repository.

- Artifact: "Movie Tracker", slug `cd5dc80c-a875-408d-894f-b78f21d1dbb7`
- Collection `movies`: one document per film (`title`, `date` as yyyy-mm-dd, `format`, `screen`,
  `seat`, and optional `time`, `rating` 1–5, `notes`). The document id is the film's id.
- Document `config/settings`: Unlimited fee, member-since date, ticket prices (`prices`) and
  member prices (`extras`) per format.
- Rules: everyone the artifact is shared with reads, only `admin` (owner/editors) writes.

## "Publish my movie data to GitHub Pages"

1. Read every document in `movies` with `db_list` (page with the cursor) and `config/settings`
   with `db_get`.
2. Write `data/movies.json` in the format of `Store.snapshot()` in `js/store.js`:
   `{ "version": 1, "exportedAt": <ISO time>, "settings": {...}, "movies": [ {id, ...fields}, ... ] }`,
   with movies sorted by date. Ask before including `settings` if the user hasn't said.
3. Commit, push, and open a pull request to `main`. Merging it triggers
   `.github/workflows/pages.yml`.

## Film details ("look up my new films")

Posters, plot, genres, runtime, director, cast and the IMDb link come from TMDB; IMDb ratings from
IMDb's datasets (datasets.imdbws.com). Never scrape imdb.com. The artifact can't reach other
sites, so Claude does the look-ups and publishes the results as the artifact's own files:

- `data/details.json` (committed): `{ version, updatedAt, films: { <film id>: info } }`, where info
  has `status` (matched/none), `tmdbId`, `imdbId`, `matchedTitle`, `year`, `runtime`, `genres`,
  `director`, `cast`, `overview`, `poster` (TMDB path), `posterFile`, `imdbRating`, `imdbVotes`,
  plus `forTitle`/`forImdb`. `js/store.js` joins an entry to a film only while the film's
  `titleKey` and `imdb` still match, so a renamed film shows as waiting for details.
- `posters/t<tmdbId>.jpg` (gitignored; already in the artifact, which keeps files it isn't sent).
- Matched films show their official title, typos fixed: info `title` (from `displayTitle` in
  `tools/match.js`: the TMDB title or UK release title nearest what was typed, keeping a re-release
  tag such as "(25th Anniversary)" or a typed year). `js/store.js` shows it everywhere; chosen
  suggestions get the typed title recased by `Movies.properTitle`. The database keeps the title as
  typed until the film is next saved from the app, and the entry still joins on its `title` key.
  `--force all` redoes every film, keeping existing matches.
- The database holds no details. A film's optional `imdb` field (from the Log form) pins its match.
- Films with `status` none or review also get `candidates` (up to 5 suggestions with full details
  and posters). The app flags them ("Needs a match") and offers the suggestions in the film's detail
  panel; picking one, or pasting an IMDb link, sets the film's `imdb` field. The app shows a picked
  suggestion straight away (status `chosen`); the next look-up pins it properly. Publish the
  suggestions' posters along with the others.

The app's **Look up again** / **Look up now** buttons (artifact only) write a document per film to
the `recheck` collection (`{title, date, requestedAt}`, id = film id) and send Claude a comment on the
artifact, which wakes a watching Claude Code session. On such a comment (or when asked to look up
films): read the thread with `read_comments`, do the steps below with `--force <ids from recheck>`,
then delete those `recheck` documents with `db_write`, and reply in the thread with what was found.
If no session is watching, the request waits in `recheck` for the next look-up.

Needs the `movietracker` environment (allows api.themoviedb.org, image.tmdb.org,
datasets.imdbws.com; the TMDB token is a network secret the proxy adds). Node's fetch needs
`NODE_USE_ENV_PROXY=1`. Steps:

1. Read `movies` and `recheck` with `db_list` and write the films to a scratch `films.json`.
2. `NODE_USE_ENV_PROXY=1 node tools/enrich.js films.json <scratch-dir> [overrides.json] --details data/details.json`
   (add `--force <id,id>` for the films in `recheck`) looks up only films with no current entry, merges them into `data/details.json` and saves
   posters to `<scratch-dir>/posters/`. Overrides map a film id to a TMDB id, a `tt` id, or null.
3. Show the user `<scratch-dir>/review.md` (uncertain or missing matches). Fix clear mistakes with
   overrides and rerun; the user can also settle any that remain in the app ("Needs a match").
4. Copy new posters into `posters/`, then `publish_files` `data/details.json` and the new
   `posters/t*.jpg` files (at most 256 per call).
5. Commit `data/details.json`; refresh `data/movies.json` too if publishing to Pages (the
   snapshot carries each film's `info` inline).

## Updating the artifact

After changing `index.html`, `css/` or `js/`, republish those files to the artifact with
`publish_files` (index.html, css/styles.css and every file in js/; data/details.json and posters/
are published by the film-details procedure). Its declared capabilities
(`db` with the rule above, `downloads`) carry over.

Run `npm test` before committing.
