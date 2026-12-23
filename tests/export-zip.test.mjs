// Exporting the song lists with their attached files, as a zip file

import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { crc32 } from "node:zlib";
import { makeSongLists, openBrowser, sleep } from "./helpers.mjs";

const EXPORT_BUTTON = "#exportBtn";
const LINK = { id: "video", type: "link", name: "Video", url: "https://example.com/" };
const isDialogOpen = page => page.run(() => document.getElementById("exportDialog").open);
const readSample = name => fs.readFileSync(path.join(import.meta.dirname, "sample-files", name));

// Returns the contents of all files in a zip, by their path. Like most programs, this looks for the files in the directory
// at the end of the zip, and then checks that the header in front of each file says the same.
function readZip(zip) {
    const end = zip.length - 22;
    if (zip.readUInt32LE(end) !== 0x06054B50) throw new Error("The zip has no end");
    const files = {};
    let entry = zip.readUInt32LE(end + 16);
    for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
        if (zip.readUInt32LE(entry) !== 0x02014B50) throw new Error(`Entry ${i} is not in the directory`);
        const nameLength = zip.readUInt16LE(entry + 28);
        const name = zip.toString("utf8", entry + 46, entry + 46 + nameLength);
        const header = zip.readUInt32LE(entry + 42);
        if (zip.readUInt32LE(header) !== 0x04034B50) throw new Error(`${name} has no header`);
        // from the zip version up to the name's length, both should be the same
        if (!zip.subarray(entry + 6, entry + 30).equals(zip.subarray(header + 4, header + 28))) throw new Error(`${name} has different headers`);
        const start = header + 30 + nameLength;
        if (zip.toString("utf8", header + 30, start) !== name) throw new Error(`${name} has another name in its header`);
        const contents = zip.subarray(start, start + zip.readUInt32LE(entry + 24));
        if (crc32(contents) !== zip.readUInt32LE(entry + 16)) throw new Error(`${name} has a wrong checksum`);
        files[name] = contents;
        entry += 46 + nameLength;
    }
    if (entry !== end) throw new Error("The directory has the wrong size");
    return files;
}

test("exporting with attached files", async t => {
    const page = await openBrowser(t);
    const songLists = makeSongLists([LINK]);
    songLists[0].songs[1].name = "Dvořák 🎻";
    await page.openWith({ songLists });
    const today = await page.run(() => new Date().toLocaleDateString("sv")); // Swedish dates look like 2026-12-22

    await page.clickInListMenu(EXPORT_BUTTON);
    await page.checkEqual("links alone don't lead to a question", await isDialogOpen(page), false);
    const csvOnly = await page.waitForDownload();
    await page.checkEqual("but directly to a CSV file", csvOnly.name, `practice-roulette-${today}.csv`);

    await page.openAttachments(0);
    await page.addFiles("My score.v2.pdf");
    await page.pressKey("Escape");
    await page.clickInListMenu(EXPORT_BUTTON);
    await page.checkEqual("with one file, the question is about one", await page.text("#exportMessage"),
        "Your songs have 1 attached file. Do you want to include it?");
    await page.click("#cancelExportBtn");
    await page.checkEqual("Cancel closes the question", await isDialogOpen(page), false);

    await page.openAttachments(1);
    await page.addFiles("page.png", "tone.wav");
    await page.pressKey("Escape");
    // pretend that one is bigger, to see the total size
    await page.run(() => {
        songLists[0].songs[0].attachments[1].size = 85 * 1024 * 1024;
        persistSongLists();
    });
    await page.clickInListMenu(EXPORT_BUTTON);
    await page.checkEqual("the question has the number of files", await page.text("#exportMessage"),
        "Your songs have 3 attached files. Do you want to include them?");
    await page.checkEqual("and their total size", await page.text("#exportZipBtn"), "Include files (zip, 85.0 MB)");

    await page.click("#exportZipBtn");
    const { name, contents } = await page.waitForDownload();
    await page.checkEqual("the zip has today's date", name, `practice-roulette-${today}.zip`);
    const files = readZip(contents);
    await page.checkEqual("it has the song lists and all files", Object.keys(files), [
        `practice-roulette-${today}.csv`, "files/Minuet - My score.v2.pdf", "files/Dvořák 🎻 - page.png", "files/Dvořák 🎻 - tone.wav"
    ]);
    const [csv, ...others] = Object.values(files);
    await page.check("the files are unchanged", ["My score.v2.pdf", "page.png", "tone.wav"].every((name, i) => others[i].equals(readSample(name))));
    await page.checkEqual("the question closes by itself", await isDialogOpen(page), false);

    await page.clickInListMenu(EXPORT_BUTTON);
    await page.check("it can be used again", await page.run(() => !document.getElementById("exportZipBtn").disabled));
    await page.click("#exportCsvBtn");
    await page.check("the CSV is the same when exported without files", (await page.waitForDownload()).contents.equals(csv));
    await page.check("and mentions the files", csv.includes("page | files/Dvořák 🎻 - page.png"), csv.toString());

    await page.checkEqual("there are no messages", page.dialogs, []);
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("files that aren't available", async t => {
    const page = await openBrowser(t);
    await page.openWith({ songLists: makeSongLists() });
    await page.openAttachments();
    await page.addFiles("page.png", "tone.wav");
    await page.pressKey("Escape");
    const [pageImage] = await page.savedAttachments();
    await page.run(id => useFileStore("readwrite", store => store.delete(id)), pageImage.id);
    await page.reload();

    page.acceptDialogs = false;
    await page.clickInListMenu(EXPORT_BUTTON);
    await page.click("#exportZipBtn");
    await page.waitFor(() => !document.getElementById("exportDialog").open);
    await page.check("they are named, and the user is asked whether to continue", page.dialogs.length === 1
        && page.dialogs[0].includes("Minuet - page.png\n") && !page.dialogs[0].includes("tone"), page.dialogs);
    await page.check("with a hint to connect to Google Drive", page.dialogs[0].includes("connect to it first"));

    page.acceptDialogs = true;
    await page.clickInListMenu(EXPORT_BUTTON);
    await page.click("#exportZipBtn");
    // this is the first download, so it also shows that nothing was downloaded after cancelling
    const files = readZip((await page.waitForDownload()).contents);
    await page.checkEqual("the others are exported", Object.keys(files).slice(1), ["files/Minuet - tone.wav"]);
    await page.check("the CSV still mentions all files", Object.values(files)[0].includes("page | files/Minuet - page.png"));

    await page.run(() => createZip = () => { throw new Error("Too big"); });
    page.dialogs.length = 0;
    await page.clickInListMenu(EXPORT_BUTTON);
    await page.click("#exportZipBtn");
    await page.waitFor(() => !document.getElementById("exportDialog").open);
    await page.check("there's a message when the zip can't be created", page.dialogs.at(-1).includes("could not be created"), page.dialogs);
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("files that are only in Google Drive", async t => {
    const page = await openBrowser(t, { hasDrive: true });
    await page.openWith({ songLists: makeSongLists() });
    await page.clickDriveButton();
    await page.openAttachments();
    await page.addFiles("page.png", "tone.wav");
    await page.waitForDriveSync();
    await page.pressKey("Escape");

    // as in a browser that hasn't downloaded the files yet
    const forgetFiles = async () => {
        await page.run(() => useFileStore("readwrite", store => store.clear()));
        await page.reload();
        await page.waitForDriveSync();
    };
    await forgetFiles();
    page.drive.isSlow = true;
    await page.clickInListMenu(EXPORT_BUTTON);
    await page.click("#exportZipBtn");
    await page.checkEqual("the progress is shown", await page.text("#exportMessage"), "Preparing file 1 of 2. This can take a while...");
    await page.check("it can't be started twice", await page.run(() => document.getElementById("exportZipBtn").disabled));
    const files = readZip((await page.waitForDownload()).contents);
    await page.check("they are downloaded first", Object.values(files)[1].equals(readSample("page.png")) && Object.values(files)[2].equals(readSample("tone.wav")));

    await forgetFiles();
    await page.clickInListMenu(EXPORT_BUTTON);
    await page.click("#exportZipBtn");
    await page.click("#cancelExportBtn");
    await sleep(1500);
    await page.checkEqual("an export can be cancelled while it's busy", [await page.downloadCount(), page.dialogs], [0, []]);

    page.drive.isSlow = false;
    await forgetFiles();
    page.drive.isBroken = true;
    await page.clickInListMenu(EXPORT_BUTTON);
    await page.click("#exportZipBtn");
    await page.waitForDownload();
    await page.check("files that can't be downloaded are named", page.dialogs.at(-1).includes("Minuet - page.png\nMinuet - tone.wav"), page.dialogs);
    await page.checkEqual("there are no errors in the page", page.errors, []);
});
