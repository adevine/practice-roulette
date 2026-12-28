// Syncing song lists and attached files with Google Drive. These tests use a fake Drive, see fake-drive.mjs.

import { test } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { isUuid, makeSongLists, openBrowser, SAMPLE_FILES_FOLDER } from "./helpers.mjs";

const EARLIER = "2026-01-01T00:00:00.000Z";
const LATER = "2026-02-01T00:00:00.000Z";

const readSample = fileName => fs.readFileSync(path.join(SAMPLE_FILES_FOLDER, fileName));
const attachmentDetails = page => page.allTexts(".attachment-details");

test("song lists", async t => {
    const page = await openBrowser(t, { hasDrive: true });
    const { drive } = page;
    // like lists saved by older versions, these songs have no ids or attachments
    const oldLists = [{ id: "one", name: "One", songs: [{ name: "A", priority: 5 }] }];
    const withAttachment = [{ id: "one", name: "One", songs: [{ name: "A", priority: 5,
        attachments: [{ id: "x", type: "link", name: "X", url: "https://example.com/" }] }] }];

    // connects a browser that has the lists above to a Drive that has other data
    const connectWith = async driveData => {
        drive.setSongs(driveData);
        await page.openWith({ songLists: oldLists, saveTime: EARLIER, browserId: "this-browser" });
        page.dialogs.length = 0;
        await page.clickDriveButton();
        return page.savedLists();
    };

    await connectWith({ lists: oldLists, browserId: "other-browser", saveTime: EARLIER });
    await page.checkEqual("the same songs with different ids don't count as different", page.dialogs, []);
    await page.check("and are saved to Drive with their ids", isUuid(drive.getSongs().lists[0].songs[0].id), drive.getSongs());

    let lists = await connectWith({ lists: withAttachment, browserId: "other-browser", saveTime: EARLIER });
    await page.checkEqual("different attachments do, so the user is asked", page.dialogs.length, 1);
    await page.checkEqual("OK uses the lists from Drive", lists[0].songs[0].attachments.length, 1);

    lists = await connectWith({ lists: [{ id: "new", name: "New", songs: [{ name: "B", priority: 1 }] }],
        browserId: "this-browser", saveTime: LATER });
    await page.checkEqual("later changes by the same browser are used without asking", [lists[0].name, page.dialogs], ["New", []]);
    await page.check("songs from Drive get ids", isUuid(lists[0].songs[0].id), lists);

    lists = await connectWith({ songs: [{ name: "C", priority: 1 }], browserId: "this-browser", saveTime: LATER });
    await page.checkEqual("a file from before multiple lists existed can be read", lists[0].songs[0].name, "C");

    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("the file with the song lists", async t => {
    const page = await openBrowser(t, { hasDrive: true });
    const { drive } = page;
    const songFiles = () => [...drive.files].filter(([, { name }]) => name === "test-songs.json");
    const songRequests = () => drive.requests.filter(request => request.endsWith("load test-songs.json") || request.startsWith("update"));

    await page.openWith({ songLists: makeSongLists() });
    await page.clickDriveButton();
    const [[id, file]] = songFiles();
    await page.checkEqual("is created in the hidden app data folder, as JSON", [file.parents, file.type], [["appDataFolder"], "application/json"]);
    await page.checkEqual("with the right data", [Object.keys(drive.getSongs()), drive.getSongs().lists],
        [["lists", "browserId", "saveTime"], await page.savedLists()]);

    await page.run(() => { songLists[0].name = "Caf\u00e9"; persistSongLists(); });
    await page.waitForDriveSync();
    await page.checkEqual("later changes replace its contents", [songFiles().map(([id]) => id), drive.getSongs().lists[0].name], [[id], "Caf\u00e9"]);
    await page.checkEqual("with one save each", songRequests(), ["upload test-songs.json", "update test-songs.json"]);

    // two browsers can create the file at the same time. The app keeps using the one that Drive lists first, even if it's newer.
    const makeData = name => JSON.stringify({ lists: [{ id: name, name, songs: [] }], browserId: "other-browser", saveTime: LATER });
    drive.files.clear();
    const firstId = drive.addFile("test-songs.json", makeData("Listed first"));
    const olderId = drive.addFile("test-songs.json", makeData("Older"));
    drive.files.get(olderId).createdTime = "2020-01-01T00:00:00.000Z";
    await page.openWith();
    await page.clickDriveButton();
    await page.checkEqual("if there are several, the first one in Drive's list is read", (await page.savedLists())[0].name, "Listed first");
    await page.run(() => { songLists[0].name = "Changed"; persistSongLists(); });
    await page.waitForDriveSync();
    await page.checkEqual("and saved", [firstId, olderId].map(id => JSON.parse(drive.files.get(id).contents).lists[0].name), ["Changed", "Older"]);

    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("uploading and downloading files", async t => {
    const page = await openBrowser(t, { hasDrive: true });
    const { drive } = page;
    await page.openWith({ songLists: makeSongLists() });
    await page.openAttachments();
    await page.addFiles("silence.mp3");
    await page.pressKey("Escape");
    await page.checkEqual("nothing is sent while not connected", drive.requests, []);

    await page.clickDriveButton();
    const [silence] = await page.savedAttachments();
    await page.checkEqual("connecting uploads files that were added before", drive.attachmentNames(), [`test-attachment-${silence.id}`]);
    const uploadedFile = [...drive.files.values()].find(({ name }) => name === `test-attachment-${silence.id}`);
    await page.check("with the right contents", uploadedFile.contents.equals(readSample("silence.mp3")));
    await page.checkEqual("to the hidden app data folder", uploadedFile.parents, ["appDataFolder"]);

    await page.openAttachments();
    await page.check("the panel says files are saved to Drive", (await page.text("#fileStorageNote")).includes("also saved to your Google Drive"));
    drive.isSlow = true;
    await page.addFiles("Low note.m4a", "My score.v2.pdf", "page.png");
    await page.check("new files are first shown as not saved yet",
        (await attachmentDetails(page))[3].endsWith("not saved to Google Drive yet"), await attachmentDetails(page));
    await page.waitFor(() => document.querySelector("#attachmentList audio"));
    await page.run(() => { window.player = document.querySelector("#attachmentList audio"); });
    drive.isSlow = false;
    await page.waitForDriveSync();
    await page.check("and then as saved",
        (await attachmentDetails(page)).every(details => details.endsWith("MB, saved to Google Drive")), await attachmentDetails(page));
    await page.check("without redrawing the panel, which would stop audio", await page.run(() => player.isConnected));

    const uploadCount = () => drive.requests.filter(request => request.startsWith("upload test-attachment")).length;
    await page.reload();
    await page.waitForDriveSync();
    await page.checkEqual("each file is uploaded only once", uploadCount(), 4);

    // a second browser, connected to the same Drive
    await page.openWith();
    await page.clickDriveButton();
    await page.checkEqual("another browser gets the attachments, but not their files yet",
        [(await page.savedAttachments()).length, await page.storedFileIds()], [4, []]);
    drive.isSlow = true;
    await page.openAttachments();
    await page.waitFor(() => document.querySelector(".attachment-missing")?.textContent === "Loading...");
    drive.isSlow = false;
    await page.waitFor(() => document.querySelectorAll('#attachmentList a[href^="blob:"]').length === 2
        && document.querySelectorAll("#attachmentList audio").length === 2);
    await page.waitFor(() => [...document.querySelectorAll("#attachmentList audio")].every(player => player.duration > 0));
    await page.checkEqual("files are downloaded when the panel opens, and then stored", (await page.storedFileIds()).length, 4);

    const downloadCount = () => drive.requests.filter(request => request.startsWith("download test-attachment")).length;
    await page.reload();
    await page.openAttachments();
    await page.waitFor(() => document.querySelectorAll("#attachmentList audio").length === 2);
    await page.checkEqual("each file is downloaded only once", downloadCount(), 4);

    await page.checkEqual("there are no errors in the page", page.errors, []);
});
