// Importing song lists with their attached files from a zip file

import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { crc32, deflateRawSync } from "node:zlib";
import { makeSongLists, openBrowser, sleep } from "./helpers.mjs";

const HEADER = "List,Song,Priority,Attachments\n";
const LINK = { id: "video", type: "link", name: "Video", url: "https://example.com/" };
const readSample = name => fs.readFileSync(path.join(import.meta.dirname, "sample-files", name));

// Returns a compressed zip file with the given { path: contents }. The changes replace values in the directory of the zip,
// to make zips that are wrong in some way.
function makeZip(files, changes = {}) {
    const parts = [];
    const directory = [];
    let position = 0;
    for (const [name, value] of Object.entries(files)) {
        const contents = Buffer.from(value);
        const packed = deflateRawSync(contents);
        const { flags = 0x0800, method = 8, checksum = crc32(contents), size = contents.length } = changes;
        const info = Buffer.alloc(26);
        info.writeUInt16LE(20, 0);
        info.writeUInt16LE(flags, 2);
        info.writeUInt16LE(method, 4);
        info.writeUInt32LE(checksum, 10);
        info.writeUInt32LE(packed.length, 14);
        info.writeUInt32LE(size, 18);
        info.writeUInt16LE(Buffer.byteLength(name), 22);
        const entry = Buffer.alloc(46);
        entry.write("PK\x01\x02", "latin1");
        info.copy(entry, 6);
        entry.writeUInt32LE(position, 42);
        directory.push(entry, Buffer.from(name));
        const local = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), info, Buffer.from(name), packed]);
        parts.push(local);
        position += local.length;
    }
    const end = Buffer.alloc(22);
    end.write("PK\x05\x06", "latin1");
    end.writeUInt16LE(Object.keys(files).length, 8);
    end.writeUInt16LE(Object.keys(files).length, 10);
    end.writeUInt32LE(Buffer.concat(directory).length, 12);
    end.writeUInt32LE(position, 16);
    return Buffer.concat([...parts, ...directory, end]);
}

// The attached files of a song: their names, types, sizes and whether the stored contents are the same as a sample file
const checkFiles = async (page, name, attachments, samples) => {
    const checksums = await page.run(async ids => {
        const files = await Promise.all(ids.map(id => useFileStore("readonly", store => store.get(id))));
        return files.map(file => file && getChecksum(new Uint8Array(file.contents)));
    }, attachments.map(({ id }) => id));
    await page.checkEqual(name, checksums, samples.map(sample => crc32(readSample(sample))));
};

test("importing an exported zip in a new browser", async t => {
    const page = await openBrowser(t);
    await page.openWith({ songLists: makeSongLists([LINK]) });
    await page.openAttachments(0);
    await page.addFiles("My score.v2.pdf", "Low note.m4a");
    await page.pressKey("Escape");
    await page.openAttachments(1);
    await page.addFiles("page.png", "silence.mp3");
    await page.pressKey("Escape");
    const withoutIds = lists => lists.map(({ name, songs }) => ({ name, songs: songs.map(({ id, attachments, ...song }) =>
        ({ ...song, attachments: attachments.map(({ id, ...attachment }) => attachment) })) }));
    const original = withoutIds(await page.savedLists());
    await page.clickInListMenu("#exportBtn");
    await page.click("#exportZipBtn");
    const { contents } = await page.waitForDownload();

    await page.openWith();
    await page.importFile("export.zip", contents);
    await page.checkEqual("gives exactly the same lists and attachments", withoutIds(await page.savedLists()), original);
    await checkFiles(page, "with the same files", [...(await page.savedAttachments(0, 0)).slice(1), ...await page.savedAttachments(0, 1)],
        ["My score.v2.pdf", "Low note.m4a", "page.png", "silence.mp3"]);
    await page.checkEqual("doesn't ask anything", page.dialogs, []);
    await page.checkEqual("shows a short message", await page.text("#toast"), "Imported 2 song lists");

    await page.openWith();
    await page.importFile("renamed.csv", contents);
    await page.checkEqual("a zip is recognized even with another name", (await page.storedFileIds()).length, 4);
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("importing a folder that was zipped again", async t => {
    const page = await openBrowser(t);
    await page.openWith();
    await page.importFile("Archive.zip", readSample("zipped-by-mac.zip"));
    const lists = await page.savedLists();
    await page.checkEqual("the lists are imported", lists.map(({ name, songs }) => [name, songs.map(song => song.name)]),
        [["Recital", ["Minuet", "Dvořák 🎻"]], ["Jazz", []]]);
    const attachments = lists[0].songs.flatMap(song => song.attachments);
    await page.checkEqual("with all attachments", attachments.map(({ name, type }) => [name, type]),
        [["Video", "link"], ["My score.v2", "sheetMusic"], ["page", "sheetMusic"], ["Low note", "audio"]]);
    await checkFiles(page, "and their files", attachments.slice(1), ["My score.v2.pdf", "page.png", "Low note.m4a"]);
    await page.checkEqual("without messages", page.dialogs, []);

    await page.openWith();
    await page.importFile("windows.zip", makeZip({
        "export\\lists.csv": HEADER + "Folk,Reel,5,Tune | files/Reel - Tune.png\n",
        "export\\files\\Reel - Tune.png": readSample("page.png")
    }));
    await checkFiles(page, "paths with backslashes work too", await page.savedAttachments(0, 0), ["page.png"]);
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("files that are already in the app", async t => {
    const page = await openBrowser(t);
    await page.openWith({ songLists: makeSongLists() });
    await page.openAttachments();
    await page.addFiles("page.png", "tone.wav");
    await page.pressKey("Escape");
    const [pageImage, tone] = await page.savedAttachments();
    const storedFileIds = async () => {
        await sleep(200); // files are deleted in the background
        return (await page.storedFileIds()).sort();
    };

    await page.importFile("changed.zip", makeZip({
        "lists.csv": HEADER + 'Recital,Minuet,50,"First page | files/Other name.png\ntone | files/Minuet - tone.wav\nNew | files/New.pdf"\nRecital,Csardas,20,\n',
        "files/Other name.png": readSample("page.png"),
        "files/Minuet - tone.wav": readSample("silence.mp3"),
        "files/New.pdf": readSample("My score.v2.pdf")
    }));
    const [first, second, third] = await page.savedAttachments();
    await page.checkEqual("an identical file is kept, also when it was renamed", [first.id, first.name], [pageImage.id, "First page"]);
    await page.check("a file that was changed is replaced", second.id !== tone.id);
    await page.checkEqual("its type comes from its contents, not its name", [second.type, second.mimeType, second.size],
        ["audio", "audio/mpeg", readSample("silence.mp3").length]);
    await checkFiles(page, "all files have the right contents", [first, second, third], ["page.png", "silence.mp3", "My score.v2.pdf"]);
    await page.checkEqual("the old file is deleted", await storedFileIds(), [first, second, third].map(({ id }) => id).sort());
    await page.check("which the question mentions", page.dialogs.length === 1 && page.dialogs[0].includes('"Recital", deleting 1 file\n'), page.dialogs);

    page.dialogs.length = 0;
    await page.importFile("partly.zip", makeZip({
        "lists.csv": HEADER + 'Folk,Reel,5,"Mine | files/Minuet - First page.png\nGone | files/Reel - Gone.pdf\nScore | files/score.pdf\nAgain | files/score.pdf"\n',
        "files/score.pdf": readSample("My score.v2.pdf")
    }));
    const attachments = await page.savedAttachments(2, 0);
    await page.checkEqual("files that aren't in the zip can still come from the app", attachments.map(({ name }) => name), ["Mine", "Score", "Again"]);
    await checkFiles(page, "every song gets its own copy", attachments, ["page.png", "My score.v2.pdf", "My score.v2.pdf"]);
    await page.checkEqual("so all ids are different", (await storedFileIds()).length, 6);
    await page.check("files that aren't available anywhere are named", page.dialogs.length === 1
        && page.dialogs[0].includes("not in the zip file or this browser:\n\nReel - Gone"), page.dialogs);

    page.dialogs.length = 0;
    await page.importFile("lists.csv", HEADER + "Blues,Song,5,Gone | files/Song - Gone.pdf\n");
    await page.check("after importing only a CSV, the message explains how to add the files",
        page.dialogs.length === 1 && page.dialogs[0].includes("compress the whole folder"), page.dialogs);
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("zip files that can't be imported", async t => {
    const page = await openBrowser(t);
    await page.openWith({ songLists: makeSongLists([LINK]) });
    const before = await page.savedLists();
    const csv = HEADER + 'Folk,Reel,5,"Good | files/good.png\nBad | files/bad.pdf"\n';
    const good = readSample("page.png");
    const withFile = (bad, changes) => makeZip({ "lists.csv": csv, "files/good.png": good, "files/bad.pdf": bad }, changes);
    const hugeFile = Buffer.alloc(101 * 1024 * 1024);
    const damaged = withFile(readSample("My score.v2.pdf"));
    // change a byte in the middle of the last file's compressed contents
    const badFileStart = damaged.indexOf("files/bad.pdf") + "files/bad.pdf".length;
    damaged[badFileStart + 60] ^= 0xFF;

    const zips = {
        "a web page with another name": [withFile(readSample("web-page-renamed.pdf")), '"bad.pdf" in the zip file: Only these types'],
        "an SVG": [withFile('<svg xmlns="http://www.w3.org/2000/svg"/>'), '"bad.pdf" in the zip file: Only these types'],
        "an image that can't be shown": [withFile(readSample("damaged.png")), "can't open it"],
        "a file that's too big": [withFile(hugeFile), '"bad.pdf" in the zip file is too big'],
        "a damaged file": [damaged, '"bad.pdf" in the zip file is damaged'],
        "wrong checksums": [withFile(good, { checksum: 1 }), "is damaged"],
        // stops at the maximum size, whatever the zip says
        "a file that's bigger than the zip says": [makeZip({ "lists.csv": hugeFile }, { size: 10 }), "is too big"],
        "a password": [withFile(good, { flags: 0x0801 }), "protected with a password"],
        "another type of compression": [withFile(good, { method: 14 }), "compressed in a way that isn't supported"],
        "no CSV file": [makeZip({ "files/good.png": good }), "no CSV file"],
        "several CSV files": [makeZip({ "a.csv": csv, "b.csv": csv }), "more than one CSV file"],
        "another CSV file": [makeZip({ "a.csv": "Name,Artist\nx,y\n" }), 'columns named "List" and "Song"'],
        "a zip that's cut off": [withFile(good).subarray(0, -30), "incomplete or damaged"]
    };
    for (const [name, [contents, expectedMessage]] of Object.entries(zips)) {
        page.dialogs.length = 0;
        await page.importFile("bad.zip", contents);
        await page.check(name, page.dialogs.length === 1 && page.dialogs[0].includes(expectedMessage), page.dialogs);
    }
    await sleep(200); // files are deleted in the background
    await page.checkEqual("nothing has changed", await page.savedLists(), before);
    await page.checkEqual("and no files are left behind", await page.storedFileIds(), []);

    page.dialogs.length = 0;
    await page.importFile("extra.zip", makeZip({
        "lists.csv": HEADER + "Folk,Reel,5,Good | files/good.png\n", "files/good.png": good, "files/huge.pdf": hugeFile, "../../evil.html": "<script>"
    }));
    await page.checkEqual("files that the CSV doesn't mention are ignored", [(await page.storedFileIds()).length, page.dialogs], [1, []]);
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("with Google Drive", async t => {
    const page = await openBrowser(t, { hasDrive: true });
    await page.openWith({ songLists: makeSongLists() });
    await page.clickDriveButton();
    await page.openAttachments();
    await page.addFiles("page.png");
    await page.waitForDriveSync();
    await page.pressKey("Escape");
    const [pageImage] = await page.savedAttachments();

    // as in a browser that hasn't downloaded the file yet
    await page.run(() => useFileStore("readwrite", store => store.clear()));
    await page.reload();
    await page.waitForDriveSync();
    page.drive.requests.length = 0;
    await page.importFile("import.zip", makeZip({
        "lists.csv": HEADER + 'Recital,Minuet,50,"page | files/page.png\nTone | files/tone.wav"\n',
        "files/page.png": readSample("page.png"),
        "files/tone.wav": readSample("tone.wav")
    }));
    await page.waitForDriveSync();
    const [first, tone] = await page.savedAttachments();
    await page.checkEqual("a file that's already in Drive is kept", first.id, pageImage.id);
    await page.checkEqual("and only new files are uploaded", page.drive.requests.filter(request => request.startsWith("upload")),
        [`upload test-attachment-${tone.id}`]);
    await page.checkEqual("nothing is deleted", page.drive.attachmentNames(), [first, tone].map(({ id }) => `test-attachment-${id}`).sort());
    await page.checkEqual("there are no errors in the page", page.errors, []);
});
