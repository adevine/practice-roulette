// Sheet music and audio files as attachments, stored in this browser

import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeSongLists, openBrowser, SAMPLE_FILES_FOLDER, sleep } from "./helpers.mjs";

const GOOD_FILES = [
    { fileName: "My score.v2.pdf", name: "My score.v2", type: "sheetMusic", mimeType: "application/pdf" },
    { fileName: "photo.JPG", name: "photo", type: "sheetMusic", mimeType: "image/jpeg" },
    { fileName: "page.png", name: "page", type: "sheetMusic", mimeType: "image/png" },
    { fileName: "scan.webp", name: "scan", type: "sheetMusic", mimeType: "image/webp" },
    { fileName: "silence.mp3", name: "silence", type: "audio", mimeType: "audio/mpeg" },
    { fileName: "silence-with-tag.mp3", name: "silence-with-tag", type: "audio", mimeType: "audio/mpeg" },
    { fileName: "Low note.m4a", name: "Low note", type: "audio", mimeType: "audio/mp4" },
    { fileName: "tone.wav", name: "tone", type: "audio", mimeType: "audio/wav" }
];

test("adding and opening files", async t => {
    const page = await openBrowser(t);
    await page.openWith({ songLists: makeSongLists() });
    await page.openAttachments();
    await page.check("the panel says files are only in this browser",
        (await page.text("#fileStorageNote")).includes("stored only in this browser"));

    await page.addFiles(...GOOD_FILES.map(({ fileName }) => fileName));
    const attachments = await page.savedAttachments();
    await page.checkEqual("all allowed types can be added at once, and are recognized",
        attachments.map(({ name, type, mimeType, size }) => ({ name, type, mimeType, size })),
        GOOD_FILES.map(({ fileName, name, type, mimeType }) =>
            ({ name, type, mimeType, size: fs.statSync(path.join(SAMPLE_FILES_FOLDER, fileName)).size })));
    await page.checkEqual("without any messages", page.dialogs, []);
    await page.checkEqual("the files are stored by attachment id",
        (await page.storedFileIds()).sort(), attachments.map(({ id }) => id).sort());

    await page.reload();
    await page.openAttachments();
    await page.waitFor(() => document.querySelectorAll("#attachmentList audio").length === 4);
    await page.waitFor(() => [...document.querySelectorAll("#attachmentList audio")].every(player => player.duration > 0));
    await page.checkEqual("after reloading, sheet music has links and audio has working players",
        [await page.count('#attachmentList a[href^="blob:"]'), await page.count("#attachmentList audio")], [4, 4]);
    const storedPdf = await page.run(async () => (await fetch(document.querySelector("#attachmentList a").href)).text());
    await page.checkEqual("the contents are unchanged",
        storedPdf, fs.readFileSync(path.join(SAMPLE_FILES_FOLDER, "My score.v2.pdf"), "utf8"));

    await page.click("#attachmentList a", 1);
    await page.checkEqual("an image opens over the page", await page.run(() =>
        [document.getElementById("imageDialog").open, document.getElementById("imageViewer").alt]), [true, "photo"]);
    await page.pressKey("Escape");
    await page.check("Esc closes only the image", await page.isAttachmentsPanelOpen()
        && !await page.run(() => document.getElementById("imageDialog").open));

    await page.click("#attachmentList a", 0);
    await sleep(500);
    await page.check("a PDF opens in a new tab", (await page.tabUrls()).some(url => url.startsWith("blob:")), await page.tabUrls());

    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("closing the panel stops audio", async t => {
    const page = await openBrowser(t);
    await page.openWith({ songLists: makeSongLists() });
    await page.openAttachments();
    await page.addFiles("silence.mp3");
    await page.waitFor(() => document.querySelector("#attachmentList audio"));
    await page.run(async () => {
        window.player = document.querySelector("#attachmentList audio");
        player.loop = true;
        await player.play();
    });
    await page.pressKey("Escape");
    await page.waitFor(() => player.paused);
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("files that can't be added", async t => {
    const page = await openBrowser(t);
    await page.openWith({ songLists: makeSongLists() });
    await page.openAttachments();

    // a file of just over 100 MB, which is "sparse" so that it takes up almost no space on the disk
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "practice-roulette-test-"));
    t.after(() => fs.rmSync(folder, { recursive: true }));
    const hugeFile = path.join(folder, "huge.wav");
    fs.writeFileSync(hugeFile, "");
    fs.truncateSync(hugeFile, 101 * 1024 * 1024);

    const badFiles = {
        "svg-renamed.png": "Only these types",      // SECURITY: SVG and HTML files could run code
        "web-page-renamed.pdf": "Only these types",
        "iphone-photo.heic": "Only these types",
        "empty.pdf": "Only these types",
        "damaged.png": "can't open it",
        "damaged.m4a": "can't open it",
        [hugeFile]: "at most 100 MB"
    };
    for (const [file, expectedMessage] of Object.entries(badFiles)) {
        page.dialogs.length = 0;
        await page.addFiles(file);
        await page.check(`${path.basename(file)} is refused, saying "${expectedMessage}"`,
            page.dialogs.length === 1 && page.dialogs[0].includes(expectedMessage), page.dialogs);
    }
    await page.checkEqual("nothing was attached or stored",
        [await page.savedAttachments(), await page.storedFileIds()], [[], []]);

    page.dialogs.length = 0;
    await page.run(() => useFileStore = async () => { throw new DOMException("Full", "QuotaExceededError"); });
    await page.addFiles("page.png");
    await page.check("a message says when the browser's storage is full",
        page.dialogs.length === 1 && page.dialogs[0].includes("not enough space"), page.dialogs);

    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("deleting files", async t => {
    const page = await openBrowser(t);
    await page.openWith({ songLists: makeSongLists() });
    await page.openAttachments(0);
    await page.addFiles("page.png", "tone.wav");
    await page.pressKey("Escape");
    await page.openAttachments(1);
    await page.addFiles("photo.JPG");
    const [pageImage, tone] = await page.savedAttachments(0, 0);
    const [photo] = await page.savedAttachments(0, 1);

    const checkStoredFiles = async (name, expectedAttachments) => {
        await sleep(200); // files are deleted in the background
        await page.checkEqual(name, (await page.storedFileIds()).sort(), expectedAttachments.map(({ id }) => id).sort());
    };

    // if the table is redrawn while a file is being added (e.g. by a Google Drive sync), it can't be attached any more
    page.dialogs.length = 0;
    await page.run(() => {
        const realCanBrowserOpen = canBrowserOpen;
        canBrowserOpen = async () => {
            canBrowserOpen = realCanBrowserOpen;
            renderSongTable(getCurrentList().songs);
            return true;
        };
    });
    await page.addFiles("scan.webp");
    await page.check("a message says when the list changed while adding a file",
        page.dialogs.length === 1 && page.dialogs[0].includes("Please try again"), page.dialogs);
    await checkStoredFiles("and the file is not left behind", [pageImage, tone, photo]);

    await page.openAttachments(0);
    await page.click("#attachmentList .delete-btn", 0);
    await page.pressKey("Escape");
    await checkStoredFiles("removing an attachment deletes its file", [tone, photo]);

    await page.run(() => {
        const select = document.querySelectorAll(".move-control select")[1];
        select.value = "jazz";
        moveSongRow(select);
    });
    await checkStoredFiles("moving a song keeps its files", [tone, photo]);

    await page.click(".row-actions .delete-btn", 0);
    await checkStoredFiles("deleting a song deletes only its own files", [photo]);

    await page.run(() => switchToList("jazz"));
    await page.clickInListMenu("#deleteListBtn");
    await checkStoredFiles("deleting a list deletes its files", []);

    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("a file that isn't stored in this browser", async t => {
    const page = await openBrowser(t);
    const missingFile = { id: "missing", type: "audio", name: "<b>Tune</b>", mimeType: "audio/mpeg", size: 5 };
    await page.openWith({ songLists: makeSongLists([missingFile]) });
    await page.openAttachments();
    await page.waitFor(() => document.querySelector(".attachment-missing").textContent.includes("not stored in this browser"));
    await page.check("its name is shown, never as HTML", (await page.text(".attachment-name")).startsWith("<b>Tune</b>"));
    await page.checkEqual("without a player", await page.count("#attachmentList audio"), 0);
    await page.checkEqual("there are no errors in the page", page.errors, []);
});
