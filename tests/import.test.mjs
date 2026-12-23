// Importing song lists from a CSV file

import { test } from "node:test";
import { isUuid, makeSongLists, openBrowser, sleep } from "./helpers.mjs";

const HEADER = "List,Song,Priority,Attachments\n";
const LINK = { id: "video", type: "link", name: "Video", url: "https://example.com/" };

// The song lists without their ids, which are easier to compare
const listsWithoutIds = async page => (await page.savedLists()).map(({ name, songs }) => ({
    name,
    songs: songs.map(({ name, priority, attachments }) => ({ name, priority, attachments: attachments.map(({ id, ...rest }) => rest) }))
}));
const listNames = async page => (await page.savedLists()).map(({ name }) => name);

test("importing an export in a new browser", async t => {
    const page = await openBrowser(t);
    const songLists = makeSongLists([
        { ...LINK, name: 'Say "hi" | live, take 2', url: "https://example.com/?a=1,2;b" },
        { ...LINK, name: "=Formula" }
    ]);
    songLists[0].name = 'My "best", list; 1';
    songLists[0].songs[0].name = "Dvořák 🎻";
    songLists[0].songs[1].name = "=1+1";
    songLists[0].songs.push({ id: "quote", name: "'=quoted", priority: 0, attachments: [{ ...LINK, name: "-minus" }] });
    await page.openWith({ songLists });
    const original = await listsWithoutIds(page);
    await page.click("#exportBtn");
    const { contents } = await page.waitForDownload();

    await page.openWith();
    await page.importFile("export.csv", contents);
    await page.checkEqual("gives exactly the same lists, instead of the empty one for new users", await listsWithoutIds(page), original);
    await page.checkEqual("shows the first one", await page.run(() => getCurrentList().name), 'My "best", list; 1');
    await page.checkEqual("doesn't ask anything", page.dialogs, []);
    await page.checkEqual("shows a short message", await page.text("#toast"), "Imported 2 song lists");
    await page.check("counts as a change", await page.run(() => localStorage.saveTime !== undefined));
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("adding and replacing lists", async t => {
    const page = await openBrowser(t);
    await page.openWith({ songLists: makeSongLists([LINK]) });

    await page.importFile("new.csv", HEADER + "Folk,Greensleeves,3,\n");
    await page.checkEqual("a new list is added at the end, without asking",
        [await listNames(page), page.dialogs], [["Recital", "Jazz", "Folk"], []]);

    const csv = HEADER + "RECITAL,minuet,7,\nBlues,Crossroads,1,\nRecital,Added,2,\n";
    const before = await page.savedLists();
    page.acceptDialogs = false;
    await page.importFile("replace.csv", csv);
    await page.checkEqual("replacing a list (ignoring case) asks first, and says what is deleted", page.dialogs, [
        'This will add 1 song list, and replace 1 song list:\n\n"Recital", deleting 1 song\n\nThis cannot be undone. Continue?'
    ]);
    await page.checkEqual("cancelling changes nothing", await page.savedLists(), before);

    page.acceptDialogs = true;
    await page.importFile("replace.csv", csv);
    const lists = await page.savedLists();
    await page.checkEqual("other lists are left alone, and lists keep their place", lists.map(({ name }) => name),
        ["RECITAL", "Jazz", "Folk", "Blues"]);
    await page.checkEqual("rows of a list don't need to be together", lists[0].songs.map(({ name, priority }) => [name, priority]),
        [["minuet", 7], ["Added", 2]]);
    await page.checkEqual("lists and songs with the same name keep their ids", [lists[0].id, lists[0].songs[0].id], ["recital", "minuet"]);
    await page.check("new songs get an id", isUuid(lists[0].songs[1].id));
    await page.checkEqual("links that are no longer mentioned are removed", lists[0].songs[0].attachments, []);

    await page.openWith({ songLists: makeSongLists([LINK]) });
    await page.importFile("two-columns.csv", "List,Song\nRecital,Minuet\n");
    const [minuet] = (await page.savedLists())[0].songs;
    await page.checkEqual("without those columns, priorities and attachments stay the same", [minuet.priority, minuet.attachments], [50, [LINK]]);

    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("attached files", async t => {
    const page = await openBrowser(t);

    // starts again with the files "page" (a PNG) and "page" (a JPG) attached to Minuet, and returns their ids
    const setUp = async () => {
        await page.openWith({ songLists: makeSongLists() });
        await page.openAttachments();
        await page.addFiles("page.png", "photo.JPG");
        page.promptText = "page";
        await page.click("#attachmentList .list-btn", 1);
        await page.pressKey("Escape");
        page.dialogs.length = 0;
        return (await page.savedAttachments()).map(({ id }) => id);
    };
    const fileIds = async (listIndex, songIndex) => (await page.savedAttachments(listIndex, songIndex)).map(({ id }) => id);
    const storedFileIds = async () => {
        await sleep(200); // files are deleted in the background
        return (await page.storedFileIds()).sort();
    };

    let [png, jpg] = await setUp();
    await page.click("#exportBtn");
    await page.importFile("export.csv", (await page.waitForDownload()).contents);
    await page.checkEqual("importing an unchanged export keeps all files", [await fileIds(0, 0), await storedFileIds()], [[png, jpg], [png, jpg].sort()]);

    await page.importFile("removed.csv", HEADER + "Recital,Minuet,50,page | files/Minuet - page.jpg\nRecital,Csardas,20,\n");
    await page.check("the question says how many files will be deleted", page.dialogs.at(-1).includes('"Recital", deleting 1 file\n'), page.dialogs);
    await page.checkEqual("only the file that is no longer mentioned is deleted", [await fileIds(0, 0), await storedFileIds()], [[jpg], [jpg]]);

    [png, jpg] = await setUp();
    await page.importFile("renamed.csv", HEADER
        + "Recital,Csardas,20,\nJazz,Minuet in G,50,\"First page | files/Minuet - page.png\npage | files/Minuet - page.jpg\"\n");
    await page.checkEqual("a song that was renamed and moved keeps its files, which can be renamed too",
        (await page.savedAttachments(1, 0)).map(({ id, name }) => [id, name]), [[png, "First page"], [jpg, "page"]]);
    await page.checkEqual("and nothing is deleted", await storedFileIds(), [png, jpg].sort());

    [png, jpg] = await setUp();
    await page.importFile("copied.csv", HEADER + "Recital 2,Minuet,50,page | files/Minuet - page.png\n");
    const [copy] = await fileIds(2, 0);
    await page.checkEqual("a list that was given another name gets its own copy of the files",
        [await fileIds(0, 0), await storedFileIds()], [[png, jpg], [png, jpg, copy].sort()]);
    await page.click(".row-actions .delete-btn");
    await page.checkEqual("so that deleting one keeps the other", await storedFileIds(), [png, jpg].sort());

    page.dialogs.length = 0;
    await page.importFile("missing.csv", HEADER + "Folk,Reel,5,\"Tune | files/Reel - Tune.mp3\nVideo | https://example.com/\"\n");
    await page.check("files that aren't available are skipped, with a message",
        page.dialogs.length === 1 && page.dialogs[0].includes("Reel - Tune"), page.dialogs);
    await page.checkEqual("the rest is imported", (await page.savedAttachments(3, 0)).map(({ name }) => name), ["Video"]);

    // change the lists while a file is being copied, like a Google Drive sync could
    [png, jpg] = await setUp();
    await page.run(() => {
        const realGetStoredFile = getStoredFile;
        getStoredFile = attachment => {
            songLists[1].name = "Changed";
            return realGetStoredFile(attachment);
        };
    });
    await page.importFile("copied.csv", HEADER + "Recital 2,Minuet,50,page | files/Minuet - page.png\n");
    await page.check("a message says when the lists changed during the import", page.dialogs.at(-1).includes("Please try again"), page.dialogs);
    await page.checkEqual("then nothing is imported or left behind",
        [await listNames(page), await storedFileIds()], [["Recital", "Jazz"], [png, jpg].sort()]);

    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("CSV files from spreadsheet programs", async t => {
    const page = await openBrowser(t);
    const expected = [{ name: "Folk", songs: [{ name: "Café, two", priority: 5, attachments: [] }, { name: "Reel", priority: 1, attachments: [] }] }];
    const text = 'List,Song,Priority,Attachments\r\nFolk,"Café, two",5,\r\nFolk,Reel,,\r\n';
    const files = {
        "Mac line endings": text.replaceAll("\r\n", "\r"),
        "Linux line endings, none at the end": text.replaceAll("\r\n", "\n").trimEnd(),
        "semicolons": 'List;Song;Priority;Attachments\r\nFolk;Café, two;5;\r\nFolk;Reel;;\r\n',
        "tabs": "List\tSong\tPriority\tAttachments\r\nFolk\tCafé, two\t5\t\r\nFolk\tReel\t\t\r\n",
        "Windows-1252 text": Buffer.from(text, "latin1"),
        "other, reordered and extra columns": 'notes,SONG , priority,list\r\nx,"Café, two",5,Folk\r\n,Reel,,Folk\r\n',
        "blank rows": `${text},,,\r\n\r\n,,,\r\n`
    };
    for (const [name, contents] of Object.entries(files)) {
        await page.openWith();
        await page.importFile("spreadsheet.csv", contents);
        await page.checkEqual(name, await listsWithoutIds(page), expected);
    }

    await page.openWith();
    await page.importFile("priorities.csv", "List,Song,Priority\nA,a,0\nA,b,100\nA,c,1000000000\nA,d,-5\nA,e,2.6\nA,f,\n");
    await page.checkEqual("priorities are kept within 0-100", (await page.savedLists())[0].songs.map(({ priority }) => priority),
        [0, 100, 100, 0, 3, 1]);
    await page.importFile("bare-link.csv", HEADER + "B,b,1,www.example.com/x\n");
    await page.checkEqual("a web address without a name gets one", (await page.savedAttachments(1, 0))[0].name, "example.com");

    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("files that can't be imported", async t => {
    const page = await openBrowser(t);
    await page.openWith({ songLists: makeSongLists([LINK]) });
    const before = await page.savedLists();
    const files = {
        "": 'columns named "List" and "Song"',
        "Name,Artist\nx,y\n": 'columns named "List" and "Song"',
        "\x00\x01\xFF binary": 'columns named "List" and "Song"',
        [HEADER]: "no song lists",
        [`${HEADER}Folk,Reel,5,\n,Jig,5,\n`]: "row 3: it has no list name",
        [`${HEADER}Folk,Reel,high,\n`]: 'row 2: the priority "high" is not a number',
        [`${HEADER}Folk,,,Video | https://example.com\n`]: "row 2: it has attachments, but no song name",
        [`${HEADER}Folk,Reel,5,Video | javascript:alert(1)\n`]: 'row 2: "javascript:alert(1)" is not a web address',
        [`${HEADER}Folk,"Reel,5,\nFolk,Jig,5,\n`]: "quotation mark is never closed"
    };
    for (const [contents, expectedMessage] of Object.entries(files)) {
        page.dialogs.length = 0;
        await page.importFile("bad.csv", contents);
        await page.check(`says "${expectedMessage}"`, page.dialogs.length === 1 && page.dialogs[0].includes(expectedMessage), page.dialogs);
    }
    await page.checkEqual("nothing has changed", await page.savedLists(), before);

    await page.importFile("html.csv", HEADER + "<b>List</b>,<img src=x onerror=alert(1)>,5,\n");
    await page.checkEqual("names are never treated as HTML", await page.count("#songTable img, option b"), 0);
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("with Google Drive", async t => {
    const page = await openBrowser(t, { hasDrive: true });
    await page.openWith({ songLists: makeSongLists() });
    await page.clickDriveButton();
    await page.openAttachments();
    await page.addFiles("page.png", "tone.wav");
    await page.waitForDriveSync();
    await page.pressKey("Escape");
    const [pageImage, tone] = await page.savedAttachments();

    // as in a browser that hasn't downloaded the files yet
    await page.run(() => useFileStore("readwrite", store => store.clear()));
    await page.reload();
    await page.importFile("import.csv", HEADER
        + "Recital,Minuet,50,page | files/Minuet - page.png\nFolk,Minuet,50,page | files/Minuet - page.png\n");
    await page.waitForDriveSync();
    const [copy] = await page.savedAttachments(2, 0);
    await page.checkEqual("the imported lists are saved to Drive", page.drive.getSongs().lists.map(({ name }) => name), ["Recital", "Jazz", "Folk"]);
    await page.checkEqual("copied files are uploaded, and deleted ones are deleted there too",
        page.drive.attachmentNames(), [pageImage, copy].map(({ id }) => `attachment-${id}`).sort());
    await page.check("the deleted file was the other one", !page.drive.attachmentNames().includes(`attachment-${tone.id}`));
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("the buttons fit on every screen size", async t => {
    const page = await openBrowser(t);
    await page.openWith({ songLists: makeSongLists() });
    const problems = [];
    for (const width of [320, 375, 430, 500, 501, 600, 768, 1100]) {
        await page.setSize(width, 800);
        const problem = await page.run(width => {
            const buttons = [...document.querySelectorAll(".actions button")].map(button => button.getBoundingClientRect());
            const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
            if (buttons.some(({ left, right }) => left < 0 || right > width)) return "off the screen";
            if (buttons.some((a, i) => buttons.slice(i + 1).some(b => overlaps(a, b)))) return "overlap";
            return null;
        }, width);
        if (problem) problems.push(`${width}px: ${problem}`);
    }
    await page.checkEqual("the practice, export and import buttons are on the screen and don't overlap", problems, []);
});
