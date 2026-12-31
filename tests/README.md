# Tests

These tests open Practice Roulette in a hidden copy of Chrome, and click, type and add files like a user would. They need [Node](https://nodejs.org) 22 or later and Chrome, and nothing has to be installed with npm.

## Running them

Run these from the main folder of the repo.

All tests, which takes about 15 seconds:

    node --test

One file:

    node --test tests/links.test.mjs

Only the tests with a certain name (the names in `test("...")`):

    node --test --test-name-pattern="practice timer"

Run them again whenever a file changes:

    node --test --watch

If Chrome isn't found, set the `CHROME_PATH` environment variable to where it is.

## What's tested

| File | What it covers |
| --- | --- |
| header.test.mjs | The ? button, and whether the header fits on every screen size |
| list-menu.test.mjs | The ... menu next to the song list dropdown, and whether the buttons fit on every screen size |
| reorder-lists.test.mjs | Changing the order of the song lists |
| songs.test.mjs | Data from older versions, and changing songs |
| export.test.mjs | Exporting the song lists |
| export-zip.test.mjs | Exporting the song lists with their attached files, as a zip file |
| import.test.mjs | Importing song lists from a CSV file |
| import-zip.test.mjs | Importing song lists with their attached files from a zip file |
| links.test.mjs | The attachments panel, and links |
| files.test.mjs | Adding, opening and deleting sheet music and audio files |
| practice.test.mjs | Picking songs, the practice timer, and the picked song's attachments |
| drive-sync.test.mjs | Syncing song lists and files with Google Drive |
| drive-problems.test.mjs | Deleting files from Google Drive, and when something goes wrong |
| app.test.mjs | Installing the page as an app, and using it offline |
| safari.test.mjs | The parts most likely to differ in Safari. Needs a Mac with Apple's command line tools, and is skipped otherwise |

The other files are shared code (helpers.mjs), a stand-in for Google Drive (fake-drive.mjs), one for Google's script for connecting to it (fake-google.js, which is the same in practice-log), a small program that opens the page in Safari's engine (safari-page.swift), and the files that the tests attach to songs (sample-files). All sample files were made for these tests, and some are broken or disguised on purpose. zipped-by-mac.zip is an export that was unzipped on a Mac and compressed again.

## Good to know

- The tests use their own empty browser profile and a fake Google Drive, so they never touch your song lists or your Google account.
- They can't check the real Google Drive or real iPhones, so try those by hand after changing anything related to them.
- Very rarely, Chrome gets stuck on a Mac when it starts. The test then fails after about 20 seconds, with a message to run it again.
- This folder is listed in _config.yml, so it isn't published to the website.
