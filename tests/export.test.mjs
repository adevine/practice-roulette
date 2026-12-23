// Exporting the song lists as a CSV file. See export-zip.test.mjs for exporting attached files too.

import { test } from "node:test";
import { makeSongLists, openBrowser } from "./helpers.mjs";

const EXPORT_BUTTON = "#exportBtn";
const BYTE_ORDER_MARK = "\uFEFF";
const HEADER = "List,Song,Priority,Attachments\r\n";

const makeFile = (id, name, mimeType) => ({ id, type: "sheetMusic", name, mimeType, size: 9 });
const makeLink = (name, url) => ({ id: name, type: "link", name, url });

test("exporting to CSV", async t => {
    const page = await openBrowser(t);
    await page.openWith({ songLists: makeSongLists([
        makeLink("Lesson video", "https://youtube.com/watch?v=abc"),
        makeFile("score", "Score", "application/pdf")
    ]) });

    await page.clickInListMenu(EXPORT_BUTTON);
    await page.click("#exportCsvBtn");
    const { name, contents } = await page.waitForDownload();
    const today = await page.run(() => new Date().toLocaleDateString("sv")); // Swedish dates look like 2026-12-22
    await page.checkEqual("the file name has today's date", name, `practice-roulette-${today}.csv`);
    await page.checkEqual("it has a row for each song and empty list, and a line for each attachment", contents.toString(),
        BYTE_ORDER_MARK + HEADER
        + 'Recital,Minuet,50,"Lesson video | https://youtube.com/watch?v=abc\nScore | files/Minuet - Score.pdf"\r\n'
        + "Recital,Csardas,20,\r\n"
        + "Jazz,,,\r\n");

    await page.click(".song-name", 1);
    await page.type(" by Monti");
    await page.clickInListMenu(EXPORT_BUTTON);
    await page.click("#exportCsvBtn");
    await page.check("changes made just before exporting are included",
        (await page.waitForDownload()).contents.toString().includes("by Monti"));

    await page.checkEqual("there are no messages", page.dialogs, []);
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("special characters", async t => {
    const page = await openBrowser(t);
    await page.openWith();
    const cells = {
        "Dvořák 🎻": "Dvořák 🎻",
        "one, two": '"one, two"',
        "one; two": '"one; two"',
        'Say "hi"': '"Say ""hi"""',
        "=1+1": "'=1+1",
        "-5 blues": "'-5 blues",
        "@home": "'@home",
        "'=quoted": "''=quoted",
        "'Round Midnight": "'Round Midnight",
        "=HYPERLINK(\"x\")": '"\'=HYPERLINK(""x"")"'
    };
    for (const [text, expected] of Object.entries(cells)) {
        await page.checkEqual(`the cell for ${text}`, await page.run(text => createCsvCell(text), text), expected);
    }
    await page.checkEqual("numbers are never changed", await page.run(() => createCsvCell(-5)), "-5");
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("paths of files", async t => {
    const page = await openBrowser(t);
    const songLists = makeSongLists([
        makeFile("1", "Score", "application/pdf"),
        makeFile("2", "score", "application/pdf"),
        makeFile("3", "Score", "image/png"),
        makeFile("4", 'a/b\\c:d*e?"f"<g>|h', "audio/mpeg"),
        makeFile("5", "../../secret", "audio/wav"),
        makeFile("6", "x".repeat(300), "audio/mp4"),
        makeFile("8", "Caf\u00E9", "application/pdf"),
        makeFile("9", "Cafe\u0301", "application/pdf") // looks the same, but the accent is a separate character
    ]);
    // the same song and attachment names in another list
    songLists[1].songs.push({ id: "copy", name: "Minuet", priority: 1, attachments: [makeFile("7", "Score", "application/pdf")] });
    await page.openWith({ songLists });

    await page.checkEqual("are unique, and can be used on any computer", await page.run(() => [...getExportFilePaths().values()]), [
        "files/Minuet - Score.pdf",
        "files/Minuet - score (2).pdf",
        "files/Minuet - Score.png",
        "files/Minuet - a-b-c-d-e-f-g-h.mp3",
        "files/Minuet - ..-..-secret.wav",
        `files/Minuet - ${"x".repeat(91)}.m4a`,
        "files/Minuet - Caf\u00E9.pdf",
        "files/Minuet - Cafe\u0301 (2).pdf",
        "files/Minuet - Score (3).pdf"
    ]);
    await page.checkEqual("there are no errors in the page", page.errors, []);
});
