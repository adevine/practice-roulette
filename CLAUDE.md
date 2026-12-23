# Practice Roulette practice tool for musicians - project guide for Claude

Practice Roulette is a static website, hosted on Github Pages, which allows a user to enter in a list of songs, and then randomly have a song selected to practice based on a user-specified priority.

## Structure of the project and architectural principles

- Project is hosted at git@github.com:adevine/practice-roulette.git
- Project is deployed through Github Pages. Every commit and push to main results in a new deployment. A sister repo, adevine.github.io, is the root project for the Github Pages account. Note that project uses a CNAME of www.alexdevine.com, so when this repo is deployed it becomes accessible at https://www.alexdevine.com/practice-roulette.
- Since it's deployed through Github Pages, it only contains static page content, currently (2027-12-06) everything is in a single static page, index.html (plus manifest.webmanifest and service-worker.js since 2026-12-23, which make it installable as an app). index.html should contain simple, easy-to-read HTML, basic Javascript and CSS.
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

### Done, but still to be tested on an iPhone: installable app (PWA) that works offline (2026-12-23)

Set up like violin-tuner and call-and-response:

- manifest.webmanifest: the name and the short name are both "Practice Roulette" (also the `apple-mobile-web-app-title` in index.html, for iPhones). Phones may cut it off under the icon, but just "Roulette" sounds like a casino, while the app is about practicing.
- service-worker.js, registered in `window.onload`: network first, so new pushes reach people straight away, with no version numbers to update. Saved copies are only used offline. **Any new file the page needs must be added to `FILES` in service-worker.js**, or it won't work offline (tests/app.test.mjs checks this for files mentioned in the HTML and the manifest). Its cache is named `practiceRoulette`, as caches are shared with the sister apps.
- Icon: images/icon.svg is the source, a roulette wheel with the ball in the green pocket and two notes in the middle, in the style of the sister apps' icons. It replaced the violin on an hourglass (favicon-512.png). The PNGs (icon-512.png, icon-192.png, also used for the browser tab, and the 180 pixel apple-touch-icon.png for iPhones and iPads) were rendered from it with macOS Quick Look (`qlmanage -t -s <size>`). Re-render them if the SVG changes.
- If the app is opened offline, Google's sign-in script can't be loaded. It's loaded once the device is back online (`retryGoogleScriptWhenOnline`), and changes made in the meantime are then saved to Drive, if the connection hasn't expired.

To test by hand in the app installed on an iPhone, as others have reported problems with these in installed iPhone apps: connecting to Google Drive (it opens a popup), opening a PDF and getting back to the app, and exporting. Also the practice timer's bell, and opening the app in airplane mode.

Known limitations:

- On iPhones and iPads, and with Safari's "Add to Dock" on a Mac, the installed app has its own storage, separate from Safari. So it starts with an empty list, and song lists have to be brought over with Google Drive, or with Export and Import. The `?` instructions explain this. In Chrome, the app and the browser share the same data.

### Done: new export and import (planned 2026-12-22, finished 2026-12-23)

Goal: replace the emailed export link with files. Export downloads all song lists as a CSV that opens well in a spreadsheet program, or as a zip file with that CSV and the attached files. A new Import button reads both.

Decisions:

- Export always includes all lists.
- If no song has a file attached, export downloads the CSV right away, without asking anything (links are in the CSV, so they don't count as files). Otherwise it asks, with 3 buttons: "Include files (zip, 85 MB)" with the actual total size, "Song lists only (CSV)" and "Cancel".
- Import adds lists whose name isn't used yet, and replaces lists with the same name (ignoring case, as elsewhere in the app). Lists that aren't in the import are left alone.
- Import asks for confirmation once for everything, saying what will be added, replaced and deleted, e.g. "Adds Jazz. Replaces Recital, which deletes 2 songs and 3 files." If nothing is replaced, it doesn't need to ask.
- Import is all or nothing: check everything and store the files before changing any list, so that a problem never leaves a half-finished import.
- The CSV always mentions attached files, also when they are not included. If an import mentions a file but doesn't include it, the file already in the app is kept. If there is none, that attachment is skipped, and the user is told. Without this, exporting a CSV, editing it in a spreadsheet and importing it again would delete all files, also from Drive.
- The old export and import with `?songLists=` links is removed completely. Old links don't need to keep working.
- No new dependencies: the CSV and zip code is our own, as small as possible.

CSV format:

```csv
List,Song,Priority,Attachments
Recital,Minuet,50,"Lesson video | https://youtube.com/watch?v=abc
Score | files/Minuet - Score.pdf"
Recital,Csardas,20,
Jazz,,,
```

- There is one row per song. A list without songs has one row with only its name.
- The Attachments cell has one attachment per line: its name, then ` | `, then a web address or the path of a file in the zip. Split each line at its last ` | `, as names can contain that too, but addresses and paths can't.
- Files in the zip are named after their song and attachment. Characters that aren't allowed in file names (on any system) are replaced, and a number is added to names that are already used.
- Export writes UTF-8 with a byte order mark, as Excel otherwise shows accented letters wrong.
- Spreadsheets treat text starting with `=`, `+`, `-` or `@` as a formula, so export puts a `'` in front of it, and import removes it again.
- Import finds columns by the names in the first row, in any order, and ignores other columns. It accepts commas, semicolons and tabs between cells, as spreadsheet programs save CSVs differently depending on the country, and falls back to Windows-1252 if the text isn't valid UTF-8.
- A blank priority becomes 1, and numbers outside 0-100 become the nearest allowed one (very large priorities would make picking a song use too much memory). Anything else that can't be read stops the import, with a message giving the row number.

Planned commits, each small and self-contained, with tests:

1. DONE (2ba68e1): CSV export, and remove the old export and import links.
    - The file is named e.g. `practice-roulette-2026-12-22.csv`.
    - Rename the button to "Export".
2. DONE (54682ad): CSV import, with a new "Import" button next to "Export". Both have since moved to the list menu, see below.
    - Replaced lists keep their id. Songs with the same name in a replaced list keep their id. Files that are no longer used are deleted, but only after the new lists are saved.
    - A file the CSV mentions is looked for in the same song first, by its path and then by its name and type. Otherwise it's looked for by its path in the whole app, so that songs that were renamed or moved in the spreadsheet keep their files.
    - If a file ends up in two songs (e.g. because a list was renamed in the spreadsheet, so it's imported next to the old one), it's copied under a new id. Otherwise deleting one song would delete the other's file.
    - If the CSV has no Priority or Attachments column, songs that are already in the app keep their own.
    - Save pending edits first. If the lists change during the import (e.g. because a Drive sync finishes), stop and ask the user to try again, as `addFile` does.
    - An import counts as a change like any other: new save time, and saved to Drive if connected.
    - If the browser only has the empty list that new users start with, the imported lists take its place. Afterwards, show the first imported list and a short message.
3. DONE (01a31c0): Zip export, with the question described above.
    - The zip has the same CSV file as an export without files, next to the `files` folder.
    - Store files in the zip without compressing them, as PDFs, images and audio hardly get any smaller. This keeps the code simple.
    - Files that are only in Drive are downloaded first. If any aren't available, name them, and let the user continue without them or cancel.
    - The question stays open while the export is busy, showing which file it's at. Cancel stops it.
    - The zip format used allows at most 4 GB. If anything goes wrong while making it, the user can still export the CSV.
4. DONE (a5617e0): Zip import.
    - Recognize a zip by its first bytes, like in `detectFileType`, not by its name.
    - Safari on a Mac unzips downloads by default, so users may have a folder instead of a zip. Import must accept that folder zipped again by the user: compressed (use the browser's own `DecompressionStream`), inside a folder, and with extra files such as `__MACOSX` and `._` files. If a plain CSV mentions files that aren't available, the message should explain how to do this.
    - If a file in the zip is identical to one already in the app (the same size and checksum, whatever its name), that one is kept, so it isn't uploaded to Drive again. If it's different, it replaces the old one under a new id.
    - Files mentioned in the CSV that aren't in the zip can still come from the app, as with a CSV import.
    - `checkAndStoreFile` has the checks that files added by hand also go through. If any file fails them, nothing is imported.

Security rules, as an imported file can come from someone else:

- Every file goes through the same checks as one added by hand (`detectFileType`, `canBrowserOpen` and the maximum size), and every link through `parseWebAddress`.
- A tiny zip can unpack to something enormous. Only unpack files that the CSV mentions, and stop unpacking a file as soon as it passes the maximum size, instead of trusting the size given in the zip.
- Names are only ever shown as text, never put into HTML.

Known limitations:

- Exporting very many large files can use too much memory, especially on phones. That's why the question shows the total size.
- Spreadsheet programs can change values when saving, e.g. turn a song named "3-4" into a date.

Tested by hand on 2026-12-23: editing the CSV in a spreadsheet program and importing it again, and exporting and importing a zip in Safari, including one that was unzipped and zipped again. Export, import and the "..." menu were also tested on an iPhone.

### Done: a calmer user interface (2026-12-22)

Goal: the page had become busy, with a bright button for everything. What's used most should stand out, and what's used rarely should be out of the way. Done between steps 2 and 3 of the new export and import. Each is its own commit, so they can be reviewed separately:

1. DONE (0439f94): A "..." menu (`#listMenu`) next to the song list dropdown, with New list, Rename and Delete for the current list, and Export and Import for all lists. It's a `<details>` element instead of a popover, so that it also works on older iPads.
2. DONE (9bc9987): Quieter buttons in the song rows: outlined like "Add song", in blue, and red for ✖. Plain icons without an outline were tried first, but it was hard to tell that they were buttons. The paperclip is now an inline SVG, as emojis can't be given another color in a way that works in Safari.
3. DONE (9bc9987): Make the practice buttons stand out: they are larger, bold and solid, and "Add song" is outlined. On phones, the practice buttons are below each other.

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
7. DONE, but replaced by the new export and import above: "Export all lists" (changed from the original plan on 2026-12-06). Export is now only for copying everything to another browser when not using Google Drive. The emailed link carries all lists (names and songs, no ids) as URL-safe base64 JSON in a `songLists` parameter. Opening the link replaces all lists in that browser (asking first if it already has data), removes the parameter from the address bar, and counts as a change (new save time, saved to Drive if connected). Old `?songs=` links are ignored. The button is enabled unless all that's left is a single empty list.

Future:

- The legacy localStorage `songs` key is left in place after migration for rollback safety; remove it in a later cleanup.
- `browserId` in the Drive file could be replaced by tracking the Drive save time each browser last synced with (see the known limitation below).

Known limitations:

- If a change is made after the Google Drive token has expired, and Drive was last written by a different browser (including localhost vs the live site, which have separate localStorage), the reconnect sync shows the "song lists from Google Drive differ" prompt even though Drive hasn't changed. Accepted for now (2026-12-06), as real users rarely switch browsers like that.