# Practice Roulette practice tool for musicians - project guide for Claude

Practice Roulette is a static website, hosted on Github Pages, which allows a user to enter in a list of songs, and then randomly have a song selected to practice based on a user-specified priority. Songs can have links, sheet music and audio files attached, and the page can be installed as an app that works offline.

**Read the relevant section of [CLAUDE-DECISIONS.md](CLAUDE-DECISIONS.md) before changing how any of these work:** song lists and their data, attachments, Google Drive syncing, export and import, the installable app, or the look of the page. It explains how they work and why, including things that are easy to break without noticing.

## Structure of the project and architectural principles

- Project is hosted at git@github.com:adevine/practice-roulette.git
- Project is deployed through Github Pages. Every commit and push to main results in a new deployment. A sister repo, adevine.github.io, is the root project for the Github Pages account. Note that project uses a CNAME of www.alexdevine.com, so when this repo is deployed it becomes accessible at https://www.alexdevine.com/practice-roulette.
- It only contains static content. The whole app is in a single page, index.html, which should contain simple, easy-to-read HTML, basic Javascript and CSS. Only the code that is shared with a sister project has its own file, `google-drive.js`. manifest.webmanifest and service-worker.js make it installable as an app.
- Song lists are saved in the browser's localStorage, and attached files in IndexedDB. Users can also connect their Google Drive, and then both are synced with it. This only uses the client-side library https://accounts.google.com/gsi/client, so no server is needed, and a very narrow scope, https://www.googleapis.com/auth/drive.appdata, which only gives access to the app's own hidden folder.
- The privacy policy is privacy-practiceroulette.html in the adevine.github.io repo. Update it if the app starts storing or sending anything new.

## Principles

- Again, simple, static structure. HTML content is 4-spaced indented, with appropriate comments.
- No build step. Pushing to Github alone is enough to trigger a deploy.
- No new dependencies, frameworks or services without asking first.
- Tests are in the `tests` folder, and use only Node's built-in test runner and Chrome. Run them all with `node --test` after every change to index.html or service-worker.js, and add tests for new features. See tests/README.md.
- No special dashes anywhere (i.e. endash or emdash). Just use hyphens instead.
- Files that shouldn't be on the website (tests and these notes) are listed in `_config.yml`.
- **Any new file the page needs must be added to `FILES` in service-worker.js**, or it won't work offline.
- **Keep `google-drive.js` the same in this project and in practice-log.** It has the generic code for connecting to Google Drive. Make every change to it in both, and run the tests of both. Anything that is only for one app belongs in that app's index.html. The same goes for `tests/fake-google.js`. A test in practice-log fails if they differ.
- Browser storage is shared with the sister apps. localStorage, IndexedDB and the Cache API belong to the whole origin (https://www.alexdevine.com), not to a path, so /violin-tuner/ and /call-and-response/ see the same data. Therefore:
    - Prefix all NEW storage names with `practiceRoulette`, e.g. a localStorage key `practiceRoulette.someKey`. A few older keys have no prefix, and stay as they are.
    - Never clear storage wholesale (e.g. `localStorage.clear()`), as that would delete the other apps' data too.

## Security rules

Song lists and files can come from someone else, through an import or Google Drive, so never trust them. Code running in our page would have access to the Drive token and the data of all the sister apps.

- Only accept the file types in `FILE_TYPES`, detected from the first bytes of the file (`detectFileType`), not from its name or the type the browser reports. Set the type of the Blob ourselves.
- Never allow SVG or HTML files, as they can run script when opened from our page.
- Links must be `http:` or `https:`. Check this with `parseWebAddress` when showing a link as well as when adding it. Open links with `rel="noopener noreferrer"`.
- Show names with `textContent` or `value`, never by putting them into HTML.
- Imported files go through the same checks as files added by hand (`checkAndStoreFile`). Only unpack files that the CSV mentions, and stop as soon as one passes the maximum size, instead of trusting the size given in the zip.

## Status

Keep this section short: only what is in progress, and ideas for later. The plan for a larger feature gets its own file while it's being built (`CLAUDE-PLAN-<feature>.md`, also listed in `_config.yml`). When it's finished, move the decisions worth keeping to CLAUDE-DECISIONS.md, without the steps and commits, and delete the plan.

In progress: nothing at the moment.

Ideas for later:

- Spaced repetition as a central concept of the app, instead of picking each song independently of earlier picks. Songs practiced recently would be less likely to come up again, which also avoids the same song being picked several times in a row. It would need a practice history for each song, kept between app starts, and probably a way to say how well it went.
- Video playalongs (e.g. MP4 and MOV). Phone videos can reach 100 MB in a minute or two, and not all browsers play every format.
- MusicXML or Guitar Pro files, which would need a new library to display.
- Clean up files that no song refers to any more, e.g. after the Drive lists replaced the local ones.
- Remove the old localStorage `songs` key, which was left in place after migrating to multiple lists.
- Replace `browserId` in the Drive file by tracking the Drive save time each browser last synced with, which would avoid an unnecessary question (see the known limitations of Google Drive syncing).
