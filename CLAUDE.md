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
- Tests are in the `tests` folder, and use only Node's built-in test runner and Chrome. Run them all with `node --test` after every change to index.html, and add tests for new features. See tests/README.md. They are excluded from the website in `_config.yml`.
- No special dashes anywhere (i.e. endash or emdash). Just use hyphens instead.
- Browser storage is shared with the sister apps. localStorage, IndexedDB and the Cache API belong to the whole origin (https://www.alexdevine.com), not to a path, so /violin-tuner/ and /call-and-response/ see the same data. Therefore:
    - Prefix all NEW storage names with `practiceRoulette`, e.g. a localStorage key `practiceRoulette.someKey`. This matches the style suggested in call-and-response (`callAndResponse.key`).
    - The older keys without a prefix stay as they are: `songs`, `songLists`, `currentListId`, `browserId`, `saveTime`, `gat`, `gdriveTokenExpiresAt`. As of 2026-12-22 none of them clash with the sister apps (violin-tuner uses `instrument`, `mode`, `intonation` and `key`).
    - Never clear storage wholesale (e.g. `localStorage.clear()`), as that would delete the other apps' data too.

## Status

Track current updates and next steps here in this section.

### Done: song attachments (planned and finished 2026-12-22)

Goal: users can add attachments to any song, and see them when that song is picked to practice. There are 3 types:

- Links: web addresses, e.g. YouTube videos or online sheet music.
- Sheet music files: PDF, JPG, PNG and WebP.
- Playalong files: audio only for now, as MP3, M4A and WAV.

Decisions:

- Files work without Google Drive, with a note saying they are stored only in this browser. When Drive is connected they sync automatically, with no separate setting.
- The maximum size is 100 MB per file.
- Export/import is not extended to attachments, as it will be completely revamped after this feature.
- No new dependencies, and no change to the Drive scope.

How it works for the user:

- Each song row gets a 📎 button showing the number of attachments. It opens a panel for that song to add a link or file, and to open, rename or remove attachments. The app works out the type of a file by itself. Songs need a name before they can have attachments.
- When a song is picked, its attachments are shown under "You should practice...", with a built-in player for audio. Images open over the page. Links and PDFs open in a new tab.

Data shape:

- Songs become `{ id, name, priority, attachments }`, where `id` comes from `crypto.randomUUID()`.
- Attachments are `{ id, type: "link", name, url }`, or `{ id, type: "sheetMusic" | "audio", name, mimeType, size }` for files. They are saved with the song lists, in localStorage and `songs.json`.
- File contents are never put in localStorage or `songs.json`. They go in an IndexedDB database named `practiceRoulette`, in an `attachmentFiles` store, as `{ mimeType, contents }` by attachment id. The contents are an ArrayBuffer, because Safari can't store Blobs in private windows.
- In Drive, each file is saved separately in the app data folder, named `attachment-<attachment id>`, so no Drive file ids need storing.
- File contents never change after being added (only added or deleted), so they can't have edit conflicts.

Security rules:

- Only accept the file types above, checking the first bytes of the file and not just its name or the type the browser reports. Set the type of the Blob ourselves from that check, including for files downloaded from Drive.
- Never allow SVG or HTML files. Opened from our page they could run script as www.alexdevine.com, with access to the Drive token and the data of all the sister apps.
- Links must be `http:` or `https:`. Check this when showing a link as well as when adding it, as data can also come from Drive (and later from imports). Open links with `rel="noopener noreferrer"`.
- Set attachment names with `textContent` or `value`, never by putting them into HTML.

Planned commits, each small and self-contained:

1. DONE (e6be483): Song ids and the `attachments` array, no visible UI change.
    - Saving currently rebuilds songs from the table as only name and priority, which would lose attachments, so rows need to keep their song's id and attachments. Moving a song keeps both.
    - Songs without ids (from localStorage, Drive or import) are given one when loaded, without changing the save time.
    - `songListsHaveSameContent` must ignore song ids, as browsers that migrated separately have different ones.
    - A row whose name is blank is currently dropped when saving. If its song has attachments, keep the last saved name instead.
    - Export only names and priorities, so links don't include attachments the other browser can't open.
2. DONE (b5800eb): Links: the 📎 button and the attachments panel (a native `<dialog>`). Asks for confirmation before deleting a song that has attachments, and mentions attachments when deleting a list. The panel closes if the song table is redrawn, e.g. when a Drive sync replaces the lists. Attachments are always shown through `createAttachmentElement`, which checks the address with `parseWebAddress`.
3. DONE (6c3ca68): Files, stored in this browser only. Several files can be added at once.
    - Ask the browser to keep our data (`navigator.storage.persist()`) when the first file is added. It may refuse.
    - Show a clear message if a file is too big, is not an allowed type, can't be played, or doesn't fit in the browser's storage.
    - Deleting an attachment, song or list also deletes its files.
    - Load files when the panel opens, so that opening one is a direct click on a real link. Safari may block a new tab opened after a wait.
    - Adding a photo on an iPhone works (tested by hand on 2026-12-22), although HEIC, which iPhones often use for photos, is not an allowed type.
    - Update privacy-practiceroulette.html in the adevine.github.io repo, which currently says only the practice list is stored. Cover files in the browser and in Drive.
4. DONE (746db94): Show the picked song's attachments when practicing, in `#pickedAttachments`. They are only redrawn when a different song is picked or the picked song's attachments change, not on every tick of the countdown, or audio would stop. When the timer picks a different song, any audio playing stops. If it picks the same song again, the audio keeps playing.
5. DONE (5f6960d): Sync files to Drive, in the "Google Drive: syncing attached files" section of the JavaScript.
    - `syncFilesWithDrive` does everything: it gets the list of files in Drive, does pending deletes, then uploads files that are missing from Drive. It runs after a list sync, after files are added or deleted, and on page load if still connected. Syncs are queued so that only one runs at a time. A failed upload is tried again on the next sync.
    - It must never run before the song lists are loaded, as they decide which files are in use. Google's script finishes loading before `window.onload`, so don't call it from `initGoogleDrive`.
    - All uploads use Drive's resumable upload type, as the others only allow files up to 5 MB.
    - A file is downloaded when it is first needed (see `getFileUrl`), then kept in this browser. Its type is detected again from its contents.
    - The panel shows whether each file is saved to Drive. If the user's Drive is full, they are told once per visit.
    - Files in the app data folder can't go to the trash, so deleting is permanent. A Drive file is only deleted when the user deletes its attachment, never just because no song refers to it, as another browser's lists may still do so. Ids of deleted attachments wait in `practiceRoulette.pendingDriveDeletes` until the next sync, which skips any that are in use again (e.g. because the user chose the lists from Drive).
    - Disconnecting revokes the app's access, but Google keeps the app data folder (tested by hand on 2026-12-22).
    - Uploading (including files over 5 MB), downloading in a second browser and deleting were tested by hand with a real Google account on 2026-12-22.

Future:

- Video playalongs (e.g. MP4 and MOV). Phone videos can reach 100 MB in a minute or two, and not all browsers play every format.
- Revamp export/import, including attachments. Files could then come from other people, so apply the security rules above to everything imported.
- MusicXML or Guitar Pro files, which would need a new library to display.
- Clean up files that no song refers to any more, e.g. after the Drive lists or an import replaced the local ones.

Known limitations:

- By default Safari can delete all of a site's stored data after 7 days of browser use without a visit. Without Drive, attached files would be lost (as song lists already are).
- Browsers slow down background tabs, so the practice timer bell can ring late while a PDF or link is open in another tab.
- A browser or tab still running a version of the page from before attachments removes them from the song lists when it saves. The files themselves are not deleted.

### Done: multiple song lists (started 2026-12-06)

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