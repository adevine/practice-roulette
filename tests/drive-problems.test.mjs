// Deleting attached files from Google Drive, and problems with Drive. These tests use a fake Drive, see fake-drive.mjs.

import { test } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { makeSongLists, openBrowser, SAMPLE_FILES_FOLDER, sleep } from "./helpers.mjs";

const EARLIER = "2026-01-01T00:00:00.000Z";
const LATER = "2026-02-01T00:00:00.000Z";

const readSample = fileName => fs.readFileSync(path.join(SAMPLE_FILES_FOLDER, fileName));

test("deleting files", async t => {
    const page = await openBrowser(t, { hasDrive: true });
    const { drive } = page;
    const pendingDeletes = () => page.run(() => getPendingDriveDeletes());
    await page.openWith({ songLists: makeSongLists() });
    await page.clickDriveButton();
    await page.openAttachments();
    await page.addFiles("page.png", "tone.wav", "silence.mp3");
    await page.waitForDriveSync();
    const [pageImage, tone, silence] = await page.savedAttachments();
    const names = (...attachments) => attachments.map(({ id }) => `attachment-${id}`).sort();

    await page.click("#attachmentList .delete-btn", 0);
    await page.waitForDriveSync();
    await page.checkEqual("removing an attachment deletes its file from Drive", drive.attachmentNames(), names(tone, silence));
    await page.pressKey("Escape");

    page.dialogs.length = 0;
    await page.clickDriveButton();
    await page.check("disconnecting warns about files that aren't in this browser", page.dialogs[0].includes("Attached files"), page.dialogs);
    await page.openAttachments();
    await page.click("#attachmentList .delete-btn", 0);
    await page.pressKey("Escape");
    await page.checkEqual("while disconnected, deleted files stay in Drive", drive.attachmentNames(), names(tone, silence));
    await page.checkEqual("but are remembered", await pendingDeletes(), [tone.id]);
    await page.clickDriveButton();
    await page.checkEqual("and deleted after connecting again", [drive.attachmentNames(), await pendingDeletes()], [names(silence), []]);

    // delete the last file while disconnected, but then choose the lists from Drive, which still have it
    await page.clickDriveButton();
    await page.openAttachments();
    await page.click("#attachmentList .delete-btn", 0);
    await page.pressKey("Escape");
    drive.setSongs({ ...drive.getSongs(), browserId: "other-browser", saveTime: LATER });
    await page.clickDriveButton();
    await page.checkEqual("a file that is in use again is not deleted", [drive.attachmentNames(), await pendingDeletes()], [names(silence), []]);

    // Google's sign-in script is ready before the song lists are loaded, when no files seem to be in use
    await page.run(id => savePendingDriveDeletes([id]), silence.id);
    await page.reload();
    await page.waitForDriveSync();
    await page.checkEqual("also not while the page is still loading", drive.attachmentNames(), names(silence));

    drive.addFile("attachment-unknown", "x");
    drive.addFile(`attachment-${silence.id}`, "x"); // two browsers can upload the same file at the same time
    drive.pageSize = 2;
    await page.click(".row-actions .delete-btn", 0);
    await page.waitForDriveSync();
    await page.checkEqual("deleting a song deletes its files and any copies, but never files of unknown songs",
        drive.attachmentNames(), ["attachment-unknown"]);

    await page.openAttachments();
    drive.isSlow = true;
    await page.addFiles("photo.JPG");
    await sleep(300); // now the upload is busy
    await page.click("#attachmentList .delete-btn", 0);
    drive.isSlow = false;
    await page.waitForDriveSync();
    await page.checkEqual("a file deleted during its upload is not left behind", drive.attachmentNames(), ["attachment-unknown"]);

    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("when something goes wrong", async t => {
    const page = await openBrowser(t, { hasDrive: true });
    const { drive } = page;

    // SECURITY: files in Drive should always be ones that this app uploaded, but check them anyway
    const unsafeFile = { id: "unsafe", type: "sheetMusic", name: "Unsafe", mimeType: "image/png", size: 9 };
    const lateFile = { id: "late", type: "audio", name: "Late", mimeType: "audio/mpeg", size: 9 };
    drive.setSongs({ lists: makeSongLists([unsafeFile, lateFile]), browserId: "other-browser", saveTime: EARLIER });
    drive.addFile("attachment-unsafe", readSample("svg-renamed.png"));
    await page.openWith();
    await page.clickDriveButton();
    await page.openAttachments();
    await page.waitFor(() => [...document.querySelectorAll(".attachment-missing")].filter(message =>
        message.textContent.includes("could not be loaded")).length === 2);
    await page.checkEqual("an unsafe file from Drive is not opened or stored",
        [await page.count("#attachmentList a"), await page.storedFileIds()], [0, []]);
    await page.pressKey("Escape");
    drive.addFile("attachment-late", readSample("silence.mp3"));
    await page.openAttachments();
    await page.waitFor(() => document.querySelector("#attachmentList audio"));
    await page.check("a file is found once the other browser has uploaded it", true);

    page.dialogs.length = 0;
    drive.isFull = true;
    await page.addFiles("page.png");
    await page.waitForDriveSync();
    await page.addFiles("tone.wav");
    await page.waitForDriveSync();
    await page.check("the user is told only once that their Drive is full",
        page.dialogs.length === 1 && page.dialogs[0].includes("Google Drive is full"), page.dialogs);
    await page.checkEqual("the files are still stored in this browser", (await page.storedFileIds()).length, 3);

    drive.isFull = false;
    drive.isBroken = true;
    await page.addFiles("photo.JPG");
    await page.waitForDriveSync();
    await page.checkEqual("other problems with Drive show no message", page.dialogs.length, 1);
    drive.isBroken = false;
    await page.reload();
    await page.waitForDriveSync();
    await page.checkEqual("failed uploads are tried again when the page is opened", drive.attachmentNames().length, 5);

    await page.run(() => { localStorage.gdriveTokenExpiresAt = "2020-01-01T00:00:00.000Z"; });
    await page.reload();
    await page.check("when access has expired, the panel says files wait for reconnecting",
        (await page.text("#fileStorageNote")).includes("once it is reconnected"));
    await page.openAttachments();
    await page.addFiles("scan.webp");
    await page.waitForDriveSync();
    await page.checkEqual("adding a file reconnects and uploads it", drive.attachmentNames().length, 6);

    await page.checkEqual("there are no errors in the page", page.errors, []);
});
