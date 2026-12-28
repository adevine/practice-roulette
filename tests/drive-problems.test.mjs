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
    const names = (...attachments) => attachments.map(({ id }) => `test-attachment-${id}`).sort();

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

    drive.addFile("test-attachment-unknown", "x");
    drive.addFile(`test-attachment-${silence.id}`, "x"); // two browsers can upload the same file at the same time
    drive.pageSize = 2;
    await page.click(".row-actions .delete-btn", 0);
    await page.waitForDriveSync();
    await page.checkEqual("deleting a song deletes its files and any copies, but never files of unknown songs",
        drive.attachmentNames(), ["test-attachment-unknown"]);

    await page.openAttachments();
    drive.isSlow = true;
    await page.addFiles("photo.JPG");
    await sleep(300); // now the upload is busy
    await page.click("#attachmentList .delete-btn", 0);
    drive.isSlow = false;
    await page.waitForDriveSync();
    await page.checkEqual("a file deleted during its upload is not left behind", drive.attachmentNames(), ["test-attachment-unknown"]);

    await page.checkEqual("there are no errors in the page", page.errors, []);
});

// On localhost, all files have other names, so that trying something out never changes the real data of the same Google account
test("files from the live website", async t => {
    const page = await openBrowser(t, { hasDrive: true });
    const { drive } = page;
    const file = { id: "tone", type: "audio", name: "Tone", mimeType: "audio/wav", size: 9 };
    const liveSongs = JSON.stringify({ lists: [{ id: "live", name: "Live", songs: [] }], browserId: "other-browser", saveTime: LATER });
    drive.addFile("songs.json", liveSongs);
    drive.addFile("attachment-tone", "live file");
    const liveFiles = () => [...drive.files.values()].filter(({ name }) => !name.startsWith("test-"))
        .map(({ name, contents }) => [name, contents.toString()]);

    // these lists have the same attachment as the live ones, like after syncing with them in an older version
    await page.openWith({ songLists: makeSongLists([file]), saveTime: EARLIER });
    await page.clickDriveButton();
    await page.checkEqual("aren't used on localhost", [page.dialogs, (await page.savedLists())[0].name], [[], "Recital"]);
    await page.checkEqual("the lists are saved in another file", drive.getSongs().lists[0].name, "Recital");
    await page.openAttachments();
    await page.addFiles("page.png");
    await page.waitForDriveSync();
    await page.checkEqual("and so are attached files", drive.attachmentNames().filter(name => name.startsWith("test-")).length, 1);
    await page.click("#attachmentList .delete-btn", 0);
    await page.click("#attachmentList .delete-btn", 0);
    await page.waitForDriveSync();
    await page.checkEqual("deleting everything here only deletes the test files", [(await page.savedAttachments()).length, drive.attachmentNames()],
        [0, ["attachment-tone", "songs.json"]]);
    await page.checkEqual("nothing has changed in the live files", liveFiles(), [["songs.json", liveSongs], ["attachment-tone", "live file"]]);

    const names = await page.run(() => ["localhost", "127.0.0.1", "[::1]", "www.alexdevine.com"].map(hostName => getDriveFileName("songs.json", hostName)));
    await page.checkEqual("the live website uses the normal names", names, ["test-songs.json", "test-songs.json", "test-songs.json", "songs.json"]);
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("when something goes wrong", async t => {
    const page = await openBrowser(t, { hasDrive: true });
    const { drive } = page;

    // SECURITY: files in Drive should always be ones that this app uploaded, but check them anyway
    const unsafeFile = { id: "unsafe", type: "sheetMusic", name: "Unsafe", mimeType: "image/png", size: 9 };
    const lateFile = { id: "late", type: "audio", name: "Late", mimeType: "audio/mpeg", size: 9 };
    drive.setSongs({ lists: makeSongLists([unsafeFile, lateFile]), browserId: "other-browser", saveTime: EARLIER });
    drive.addFile("test-attachment-unsafe", readSample("svg-renamed.png"));
    await page.openWith();
    await page.clickDriveButton();
    await page.openAttachments();
    await page.waitFor(() => [...document.querySelectorAll(".attachment-missing")].filter(message =>
        message.textContent.includes("could not be loaded")).length === 2);
    await page.checkEqual("an unsafe file from Drive is not opened or stored",
        [await page.count("#attachmentList a"), await page.storedFileIds()], [0, []]);
    await page.pressKey("Escape");
    drive.addFile("test-attachment-late", readSample("silence.mp3"));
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

    await page.run(() => { localStorage.gdriveTokenExpiresAt = "2020-01-01T00:00:00.000Z"; });
    await page.reload();
    await page.run(() => { fakeGoogle.answer = "close"; });
    await page.clickDriveButton();
    await page.checkEqual("after closing Google's popup, the user can still reconnect",
        await page.run(() => [getGDriveState(), document.getElementById("gdriveBtn").disabled]), ["expired", false]);
    await page.run(() => { fakeGoogle.answer = "deny"; });
    await page.clickDriveButton();
    await page.checkEqual("not giving access disconnects",
        await page.run(() => [getGDriveState(), localStorage.getItem("gat"), gdriveAttachmentFiles]), ["disconnected", null, null]);

    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("large files on a slow connection", async t => {
    const page = await openBrowser(t, { hasDrive: true });
    const { drive } = page;
    // Requests to Drive normally have a time limit of two minutes, see google-drive.js. Here it's shorter than a transfer takes.
    const shortenTimeLimit = () => page.run(() => {
        const realTimeout = AbortSignal.timeout.bind(AbortSignal);
        AbortSignal.timeout = () => realTimeout(250);
    });
    await page.openWith({ songLists: makeSongLists() });
    await page.clickDriveButton();
    await shortenTimeLimit();
    await page.openAttachments();
    drive.isTransferSlow = true;
    await page.addFiles("silence.mp3");
    await page.waitForDriveSync();
    // the fake Drive keeps the file even if the page stopped waiting, so check what the page says
    const details = await page.allTexts(".attachment-details");
    await page.check("uploading them has no time limit", details[0].endsWith(", saved to Google Drive"), details);

    drive.isTransferSlow = false;
    await page.openWith(); // another browser
    await page.clickDriveButton();
    await shortenTimeLimit();
    drive.isTransferSlow = true;
    await page.openAttachments();
    await sleep(1000); // twice as long as the fake Drive takes
    await page.checkEqual("and neither has downloading them", [await page.count("#attachmentList audio"), (await page.storedFileIds()).length], [1, 1]);

    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("when Google doesn't accept the token any more", async t => {
    const page = await openBrowser(t, { hasDrive: true });
    const { drive } = page;
    await page.openWith({ songLists: makeSongLists(), saveTime: EARLIER });
    await page.clickDriveButton();
    await page.openAttachments();
    await page.run(() => { localStorage.gat = "refused-token"; }); // e.g. because access was removed in the Google account
    await page.addFiles("page.png");
    await page.waitForDriveSync();
    await page.checkEqual("the user has to reconnect", await page.run(() => [getGDriveState(), document.getElementById("gdriveBtn").className]),
        ["expired", "gdrive-expired"]);
    await page.check("and the panel says so", (await page.text("#fileStorageNote")).includes("once it is reconnected"));
    await page.checkEqual("nothing was saved to Drive", [drive.attachmentNames(), drive.getSongs().lists[0].songs[0].attachments], [[], []]);
    await page.pressKey("Escape");

    await page.clickDriveButton();
    await page.checkEqual("reconnecting saves everything", [drive.attachmentNames().length, drive.getSongs().lists], [1, await page.savedLists()]);
    await page.checkEqual("without asking anything", page.dialogs, []);
    await page.checkEqual("there are no errors in the page", page.errors, []);
});
