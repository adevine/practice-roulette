// Checks the parts of the page that are most likely to differ in Safari, using its engine (WebKit). This only works on a
// Mac with Apple's command line tools (xcode-select --install), and is skipped otherwise.

import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { startWebServer } from "./helpers.mjs";

const run = promisify(execFile); // unlike spawnSync, this lets the web server below keep working in the meantime

const canRun = process.platform === "darwin" && spawnSync("xcrun", ["--find", "swiftc"]).status === 0;

test("Safari's engine", { skip: canRun ? false : "needs a Mac with Apple's command line tools" }, async t => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "practice-roulette-test-"));
    t.after(() => fs.rmSync(folder, { recursive: true }));
    const webServer = await startWebServer();
    t.after(webServer.stop);

    const program = path.join(folder, "safari-page");
    await run("xcrun", ["swiftc", "-o", program, path.join(import.meta.dirname, "safari-page.swift")]);
    const scriptFile = path.join(folder, "script.js");
    fs.writeFileSync(scriptFile, `return JSON.stringify(await (${testInPage})())`);
    const { stdout } = await run(program, [webServer.url, scriptFile]);
    const results = JSON.parse(stdout);

    await t.test("all allowed types of files can be stored, even in a private window", () =>
        assert.deepEqual(results.goodFileProblems, [null, null, null, null, null, null, null, null]));
    await t.test("SVG and damaged files are refused", () =>
        assert.deepEqual(results.badFileProblems.map(problem => problem !== null), [true, true, true]));
    await t.test("the picked song's sheet music has links", () => assert.equal(results.linkCount, 4));
    await t.test("its audio has working players", () =>
        assert.deepEqual(results.playerDurations.map(duration => duration > 0), [true, true, true, true]));
    await t.test("a compressed zip file can be imported", () =>
        assert.deepEqual(results.importedTypes, [null, "application/pdf", "image/png", "audio/mp4"]));
    await t.test("text in buttons and text boxes is as large as in Chrome", () =>
        assert.deepEqual(results.fontSizes, ["13.333px", "13.333px"]));
});

// Note this runs inside the page, not in Node
async function testInPage() {
    const row = document.querySelector("#songTable tbody tr");
    row.querySelector(".song-name").value = "Minuet";
    saveSongTable();

    const addSample = async fileName => {
        const response = await fetch(`/tests/sample-files/${encodeURIComponent(fileName)}`);
        return addFile(row, new File([await response.blob()], fileName)); // null, or a message about the problem
    };
    const goodFileProblems = [];
    for (const fileName of ["My score.v2.pdf", "photo.JPG", "page.png", "scan.webp",
        "silence.mp3", "silence-with-tag.mp3", "Low note.m4a", "tone.wav"]) {
        goodFileProblems.push(await addSample(fileName));
    }
    const badFileProblems = [];
    for (const fileName of ["svg-renamed.png", "damaged.png", "damaged.m4a"]) {
        badFileProblems.push(await addSample(fileName));
    }

    pickSong();
    const getPlayers = () => [...document.querySelectorAll("#pickedAttachments audio")];
    for (let i = 0; i < 100 && !(getPlayers().length === 4 && getPlayers().every(player => player.duration > 0)); i++) {
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    const results = {
        goodFileProblems,
        badFileProblems,
        linkCount: document.querySelectorAll('#pickedAttachments a[href^="blob:"]').length,
        playerDurations: getPlayers().map(player => player.duration),
        fontSizes: [".add-song-btn", ".song-name"].map(selector => getComputedStyle(document.querySelector(selector)).fontSize)
    };

    // a zip file made by a Mac, which is compressed. This comes last, as importing shows another list.
    const zip = await (await fetch("/tests/sample-files/zipped-by-mac.zip")).blob();
    const { csvEntry, zipFiles } = await findExportInZip(zip);
    await importSongLists(readSongListsFromRows(readCsvRows(await unpackZipEntry(zip, csvEntry))), zip, zipFiles);
    results.importedTypes = songLists.find(({ name }) => name === "Recital").songs
        .flatMap(song => song.attachments).map(({ mimeType }) => mimeType);
    return results;
}
