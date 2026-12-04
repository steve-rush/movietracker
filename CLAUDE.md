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

## Updating the artifact

After changing `index.html`, `css/` or `js/`, republish those files to the artifact with
`publish_files` (index.html, css/styles.css and every file in js/). Its declared capabilities
(`db` with the rule above, `downloads`) carry over.

Run `npm test` before committing.
