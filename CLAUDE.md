# Practice Roulette practice tool for musicians - project guide for Claude

Practice Roulette is a static website, hosted on Github Pages, which allows a user to enter in a list of songs, and then randomly have a song selected to practice based on a user-specified priority.

## Structure of the project and architectural principles

- Project is hosted at git@github.com:adevine/practice-roulette.git
- Project is deployed through Github Pages. Every commit and push to main results in a new deployment. A sister repo, adevine.github.io, is the root project for the Github Pages account. Note that project uses a CNAME of www.alexdevine.com, so when this repo is deployed it becomes accessible at https://www.alexdevine.com/practice-roulette.
- Since it's deployed through Github Pages, it only contains static page content, currently (2027-12-06) everything is in a single static page, index.html. index.html should contain simple, easy-to-read HTML, basic Javascript and CSS.
- When a user creates the list of their songs, by default the song list data is just saved in the browser's localStorage. However, there is also an integration (already set up) with Google Drive, whereby a user can persist their song data to their GDrive account. Only the client-side library https://accounts.google.com/gsi/client is used here, which allows everything to remain only static content in this repo. We use a very narrow scope for GDrive access, https://www.googleapis.com/auth/drive.appdata. The app thus allows syncing between song data stored locally in localStorage with the GDrive data.

## Principles

- Again, simple, static structure. HTML content is 4-spaced indented, with appropriate comments.
- No build step. Pushing to Github alone is enough to trigger a deploy.
- No new dependencies, frameworks or services without asking first.
- No special dashes anywhere (i.e. endash or emdash). Just use hyphens instead.

## Status

Track current updates and next steps here in this section.

### In progress: multiple song lists (started 2026-12-06)

Goal: users can have multiple named song lists instead of a single list, selectable from a dropdown, with the ability to create, rename and delete lists. Everyone starts with one list named "Default Song List".

Data shape:

- `lists: [{ id, name, songs: [{ name, priority }] }]`, where `id` comes from `crypto.randomUUID()` so renames never break references.
- Stored in localStorage under a new `songLists` key. The Drive file (`songs.json`) becomes `{ lists, browserId, saveTime }`.
- The currently selected list ID is stored per browser in localStorage (`currentListId`) and is NOT synced to Drive.
- Backwards compatibility: the old localStorage `songs` array and the old Drive shape `{ songs, browserId, saveTime }` are migrated automatically into "Default Song List". Old `?songs=[...]` export links are deliberately NOT supported any more (see step 7).

Planned commits, each small and self-contained:

1. DONE (47c2ff9): localStorage data model and migration, no visible UI change. Export keeps using a plain songs array (the current list).
2. DONE (19792aa): Drive file format and migration. The sync logic compares list names and songs (ignoring list ids, which differ between browsers that migrated separately), and unrecognized Drive file contents are never overwritten.
3. DONE (ada00ae): List selector dropdown plus "New list" button. Pending debounced edits are saved before switching lists, so they are never saved into the wrong list, and switching lists stops any running practice timer. List names are trimmed and duplicate names (ignoring case) are rejected. Lists are kept in creation order.
4. DONE (b7b3f5d): Rename list, using the same name rules as new lists (shared promptForListName helper). Changing only the case of a list's own name is allowed.
5. DONE (6aac8f4): Delete list. Asks for confirmation first, and the Delete button is disabled when only one list is left. Edits still waiting for the delayed save in the deleted list are discarded, and the first remaining list is selected afterwards. Follow-up fix (c48d8f4): "New list" saves to Drive only once, as two quick Drive saves can arrive out of order.
6. DONE (134da59): Move a song to another list (swapped with step 7 on 2026-12-06). Each song row gets a small move control next to the delete button: a native `<select>` of the other lists laid invisibly over a button face, hidden when there is only one list. Moving uses the row's current values (including unsaved edits), appends the song to the end of the target list, saves once, stays on the current list, and shows a short message that fades away. Rows with no name are not moved. Duplicate song names in the target list are allowed. No multi-select or copy for now. Follow-up fix (1336f98): song names are set through the inputs' value properties, never put into HTML, so names with quotes are kept intact and can't inject HTML or script.
7. DONE: "Export all lists" (changed from the original plan on 2026-12-06). Export is now only for copying everything to another browser when not using Google Drive. The emailed link carries all lists (names and songs, no ids) as URL-safe base64 JSON in a `songLists` parameter. Opening the link replaces all lists in that browser (asking first if it already has data), removes the parameter from the address bar, and counts as a change (new save time, saved to Drive if connected). Old `?songs=` links are ignored. The button is enabled unless all that's left is a single empty list.

Future:

- The legacy localStorage `songs` key is left in place after migration for rollback safety; remove it in a later cleanup.
- `browserId` in the Drive file could be replaced by tracking the Drive save time each browser last synced with (see the known limitation below).
- Export links can get long with many lists and songs, and some email programs cut off `mailto:` links at around 2000 characters.

Known limitations:

- If a change is made after the Google Drive token has expired, and Drive was last written by a different browser (including localhost vs the live site, which have separate localStorage), the reconnect sync shows the "song lists from Google Drive differ" prompt even though Drive hasn't changed. Accepted for now (2026-12-06), as real users rarely switch browsers like that.