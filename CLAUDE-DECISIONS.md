# Practice Roulette - how things work, and why

Decisions that aren't obvious from the code, by feature. The ground rules are in [CLAUDE.md](CLAUDE.md), and the history is in git. Keep this up to date when a decision changes, but don't describe what the code already makes clear.

## Song lists

- Data shape: `songLists: [{ id, name, songs: [{ id, name, priority, attachments }] }]`. Ids come from `crypto.randomUUID()`, so renaming never breaks references.
- `currentListId` is stored per browser, and is NOT synced to Drive.
- Data from older versions is migrated when loaded: the single `songs` array becomes "Default Song List", and songs without ids or attachments get them. This deliberately doesn't change the save time, as the songs themselves haven't changed.
- List names are trimmed, and must be unique (ignoring case).
- The order of `songLists` is the order in the dropdown, exports and Drive. It's changed in a panel opened from the "..." menu, by dragging or with the arrow keys. Up and down buttons in each row would be simpler, but the row moves away from under the pointer after every click. While dragging, move the other rows instead of the dragged one, as taking that out of the page ends the drag.
- Edits in the song table are saved after a delay. Save them before switching lists, or they end up in the wrong list. When deleting a list, discard them.
- Saving rebuilds the songs from the table, so each row keeps its song's id and attachments. A row with a blank name is dropped, unless its song has attachments. Then the last saved name is kept.
- Save to Drive only once per action, as two quick saves can arrive out of order.
- Duplicate song names are allowed.

## Attachments

- Attachments are `{ id, type: "link", name, url }`, or `{ id, type: "sheetMusic" | "audio", name, mimeType, size }` for files. File contents are never in localStorage or `songs.json`.
- File contents are in IndexedDB, as `{ mimeType, contents }` by attachment id. The contents are an ArrayBuffer, because Safari can't store Blobs in private windows.
- File contents never change after being added (only added or deleted), so they can't have edit conflicts. A changed file gets a new id.
- Files work without Google Drive, with a note saying they are only stored in this browser. With Drive they sync automatically, with no separate setting.
- The maximum size is 100 MB per file. There is no limit for all files together.
- Files are loaded when the attachments panel opens, not when one is clicked, as Safari may block a new tab that opens after a wait.
- The panel closes if the song table is redrawn, e.g. when a Drive sync replaces the lists.
- The picked song's attachments (`#pickedAttachments`) are only redrawn when they change or a different song is picked, not on every tick of the countdown, or audio would stop playing.
- HEIC isn't an allowed type, but adding a photo on an iPhone works anyway (tested by hand).

Known limitations:

- By default Safari can delete all of a site's data after 7 days of browser use without a visit. Without Drive, song lists and files would be lost.
- Browsers slow down background tabs, so the practice timer's bell can ring late while a PDF or link is open in another tab.
- A tab still running a version of the page from before attachments removes them from the song lists when it saves. The files themselves are not deleted.

## Google Drive syncing

Connecting:

- The code is in google-drive.js, which is shared with practice-log. The names of the access token in localStorage (`gat` and `gdriveTokenExpiresAt`) must stay as they are, or users have to connect again.
- `getGDriveState` says 'notReady' until Google's script is loaded, even if there is a token that works. So after opening the app offline, nothing is saved to Drive before the lists there and here have been compared.
- On localhost, all files in Drive have `test-` before their names (`getDriveFileName`). The live website uses the same hidden folder, so testing could otherwise change or delete the real data of the same Google account. This includes attached files, as a browser that once synced the real lists has the same attachment ids. Disconnecting isn't separate: it ends the access for the live website too.
- Google's rules (https://developers.google.com/workspace/drive/api/guides/branding) don't require showing the Drive logo, but if it's shown, it may only be resized, and a button with it needs a tooltip. images/google-drive.png is their official file from 2026. The button is always white, as the green part of the logo is hard to see on the green header, and a white square behind only the logo looked odd.
- The button's state is shown by its text and a green or orange dot. A "!" to reconnect would be too severe, as that happens by itself when something is changed. That clicking it disconnects is only in the tooltip, but it asks first.

Song lists:

- They are saved in Drive as `songs.json`, with `{ lists, browserId, saveTime }`. The older `{ songs, browserId, saveTime }` is still read. Contents that aren't recognized are never overwritten.
- If there are several files named `songs.json`, use the first one that Drive lists, as the app always has. `drive.findFiles` returns the oldest first, so using that could give those users old song lists.
- When comparing lists (`songListsHaveSameContent`), ignore list and song ids, as browsers that migrated separately have different ones.

Attached files:

- Each file is saved separately in the app data folder, named `attachment-<attachment id>`, so no Drive file ids need storing.
- `syncFilesWithDrive` does everything: pending deletes first, then uploads files that are missing from Drive. Syncs are queued so that only one runs at a time, and a failed upload is tried again on the next one.
- It must never run before the song lists are loaded, as they decide which files are in use. Google's script finishes loading before `window.onload`, so don't call it as soon as `drive` says that the script is loaded.
- **A Drive file is only deleted when the user deletes its attachment**, never just because no song refers to it, as another browser's lists may still do so. Deleting is permanent, as files in the app data folder can't go to the trash.
- Ids of deleted attachments wait in `practiceRoulette.pendingDriveDeletes` until the next sync, which skips any that are in use again (e.g. because the user chose the lists from Drive).
- Uploading and downloading them has no time limit (`{ signal: null }`), unlike all other requests in google-drive.js, as 100 MB can take longer than its two minutes.
- A file is downloaded when it's first needed (`getFileUrl`), then kept in this browser. Its type is detected again from its contents.
- Disconnecting revokes the app's access, but Google keeps the app data folder (tested by hand).

Known limitations:

- If a change is made after the Drive token has expired, and Drive was last written by a different browser (including localhost and the live site), reconnecting asks whether to use the lists from Drive, even though they haven't changed there. Accepted, as real users rarely switch browsers like that.

## Export and import

Choices:

- Export always includes all lists. If no song has a file attached (links don't count), it downloads the CSV right away. Otherwise it asks whether to include the files, showing their total size.
- Import adds lists with a new name, and replaces lists with the same name (ignoring case) after asking once for everything. Other lists are left alone.
- Import is all or nothing: check everything and store the files before changing any list. If the lists change in the meantime (e.g. because a Drive sync finishes), stop and ask the user to try again.
- The CSV always mentions attached files, also when they aren't included, and import keeps files that are already in the app. Otherwise exporting a CSV, editing it in a spreadsheet and importing it again would delete all files, also from Drive.

CSV format:

```csv
List,Song,Priority,Attachments
Recital,Minuet,50,"Lesson video | https://youtube.com/watch?v=abc
Score | files/Minuet - Score.pdf"
Recital,Csardas,20,
Jazz,,,
```

- A list without songs has one row with only its name.
- There is one attachment per line. Split it at its last ` | `, as names can contain that too, but addresses and paths can't.
- Export writes UTF-8 with a byte order mark, as Excel otherwise shows accented letters wrong.
- Spreadsheets treat text starting with `=`, `+`, `-` or `@` as a formula, so export puts a `'` in front of it, and import removes it again.
- Import accepts columns in any order, and ignores unknown ones. It accepts commas, semicolons and tabs, as spreadsheet programs save CSVs differently depending on the country, and falls back to Windows-1252 if the text isn't valid UTF-8.
- If the Priority or Attachments column is missing, songs that are already in the app keep their own.
- A blank priority becomes 1, and numbers outside 0-100 the nearest allowed one, as very large priorities would make picking a song use too much memory. Anything else that can't be read stops the import, with the row number.

Which file belongs to which song:

- Replaced lists, and songs with the same name in them, keep their ids. Files that are no longer used are deleted only after the new lists are saved.
- A file the CSV mentions is looked for in the zip first. If it's identical to one already in the app (same size and checksum, whatever its name), that one is kept, so it isn't uploaded to Drive again. If it's different, it becomes a new file under a new id.
- Files that aren't in the zip are looked for in the same song, and then by path in the whole app, so that songs that were renamed or moved in the spreadsheet keep their files. If there is none, the attachment is skipped and the user is told.
- If a file ends up in two songs, it's copied under a new id. Otherwise deleting one song would delete the other's file.

Zip files:

- The zip code is our own, as small as possible. Files are stored without compressing them, as PDFs, images and audio hardly get any smaller.
- File names in the zip are made valid for all systems, and compared with `getPathKey`, so that they can't collide (ignoring case, and different ways of storing the same accented letter).
- Safari on a Mac unzips downloads by default, so import must also accept that folder zipped again by the user: compressed, inside a folder, and with extra files such as `__MACOSX` and `._` files.
- Files that are only in Drive are downloaded first. If any aren't available, the user can continue without them.

Known limitations:

- The zip format used allows at most 4 GB. Exporting very many large files can use too much memory, especially on phones.
- Spreadsheet programs can change values when saving, e.g. turn a song named "3-4" into a date.

## Installable app (PWA)

- Set up like violin-tuner and call-and-response. The service worker is network first, so new pushes reach people straight away, with no version numbers to update. Saved copies are only used offline.
- Its cache is named `practiceRoulette`, as caches are shared with the sister apps.
- The name under the icon is "Practice Roulette", although phones may cut it off. Just "Roulette" sounds like a casino, while the app is about practicing.
- images/icon.svg is the source of the icon. The PNGs (512, 192 and, for iPhones and iPads, 180 pixels) are rendered from it with macOS Quick Look (`qlmanage -t -s <size>`). Re-render them if it changes. Keep the drawing within the central circle of radius 205, as some systems crop icons to a circle.
- If the app is opened offline, Google's sign-in script can't be loaded. It's loaded once the device is back online (by google-drive.js, see `handleGDriveChange` for what happens then), and changes made in the meantime are then saved to Drive, if the connection hasn't expired.
- Connecting to Google Drive, opening PDFs, exporting, the practice timer's bell and airplane mode all work in the app installed on an iPhone (tested by hand on 2026-12-24). Others have reported problems with the first three in installed iPhone apps, so test them again after changing how they work.

Known limitations:

- On iPhones and iPads, and with Safari's "Add to Dock" on a Mac, the installed app has its own storage, separate from Safari. So it starts with an empty list. The `?` instructions explain how to bring songs over. In Chrome, the app and the browser share the same data.

## Look of the page

- What's used most should stand out, and what's used rarely should be out of the way. So the practice buttons are large and solid, other buttons are outlined, and managing, exporting and importing lists is in the "..." menu.
- The practice buttons, the picked song and the timer are above the song table, as a long list would otherwise push them off the screen. Buttons fixed to the bottom of the screen would take up too much space on phones.
- Song row buttons need their outline. Plain icons were tried, but it was hard to tell that they were buttons.
- The menu is a `<details>` element instead of a popover, so that it also works on older iPads.
- The paperclip and the attachment type icons (link, document, audio) are inline SVGs, as emojis can't be given another color in a way that works in Safari.
