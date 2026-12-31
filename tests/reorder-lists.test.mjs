// Changing the order of the song lists, with "Reorder lists" in the "..." menu

import { test } from "node:test";
import { makeSongLists, openBrowser } from "./helpers.mjs";

const HANDLE = "#reorderList .drag-handle";
const makeLists = (...names) => names.map(name => ({ id: `id of ${name}`, name, songs: [] }));
const savedNames = async page => (await page.savedLists()).map(({ name }) => name);
const namesInPanel = page => page.allTexts("#reorderList li span");
const namesInDropdown = page => page.allTexts("#listSelect option");
const isPanelOpen = page => page.run(() => document.getElementById("reorderDialog").open);

test("reordering the song lists", async t => {
    const page = await openBrowser(t);
    await page.openWith({ songLists: makeLists("A", "<b>B</b>", "C", "D"), currentListId: "id of C" });

    await page.clickInListMenu("#reorderListsBtn");
    await page.checkEqual("the panel shows all lists, never as HTML", await namesInPanel(page), ["A", "<b>B</b>", "C", "D"]);
    await page.drag(HANDLE, 0, 2);
    await page.checkEqual("a list can be dragged down several places", await namesInPanel(page), ["<b>B</b>", "C", "A", "D"]);
    await page.drag(HANDLE, 3, 0);
    await page.checkEqual("and up", await namesInPanel(page), ["D", "<b>B</b>", "C", "A"]);
    await page.checkEqual("it isn't highlighted any more afterwards", await page.count("#reorderList .dragging"), 0);
    await page.checkEqual("nothing is saved yet", await savedNames(page), ["A", "<b>B</b>", "C", "D"]);

    await page.click("#saveReorderBtn");
    await page.checkEqual("Done closes the panel", await isPanelOpen(page), false);
    await page.checkEqual("and saves the new order", await savedNames(page), ["D", "<b>B</b>", "C", "A"]);
    await page.checkEqual("which the dropdown shows", await namesInDropdown(page), ["D", "<b>B</b>", "C", "A"]);
    await page.checkEqual("the same list is still selected", await page.run(() => document.getElementById("listSelect").value), "id of C");
    await page.checkEqual("the lists to move a song to have the new order too", await page.allTexts(".move-control option"),
        ["Move to list:", "D", "<b>B</b>", "A"]);
    await page.reload();
    await page.checkEqual("the order is kept after reloading", await namesInDropdown(page), ["D", "<b>B</b>", "C", "A"]);

    await page.clickInListMenu("#reorderListsBtn");
    await page.run(selector => document.querySelector(selector).focus(), HANDLE);
    for (const key of ["ArrowUp", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp"]) {
        await page.pressKey(key);
    }
    await page.checkEqual("the arrow keys move a list too, up to the ends", await namesInPanel(page), ["<b>B</b>", "C", "D", "A"]);
    await page.pressKey("Escape");
    await page.checkEqual("Escape closes the panel", await isPanelOpen(page), false);
    await page.clickInListMenu("#reorderListsBtn");
    await page.checkEqual("without changing the order", await namesInPanel(page), ["D", "<b>B</b>", "C", "A"]);
    await page.drag(HANDLE, 0, 1);
    await page.click("#cancelReorderBtn");
    await page.checkEqual("and so does Cancel", [await isPanelOpen(page), await savedNames(page)], [false, ["D", "<b>B</b>", "C", "A"]]);
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("reordering keeps songs, and edits that aren't saved yet", async t => {
    const page = await openBrowser(t);
    const link = { id: "video", type: "link", name: "Video", url: "https://example.com/" };
    await page.openWith({ songLists: makeSongLists([link]) });
    await page.click(".song-name", 1);
    await page.type("!");
    await page.clickInListMenu("#reorderListsBtn");
    await page.drag(HANDLE, 0, 1);
    await page.click("#saveReorderBtn");
    const [jazz, recital] = makeSongLists([link]).reverse();
    const savedLists = await page.savedLists();
    await page.check("the edit is saved", savedLists[1].songs[1].name.includes("!"), savedLists);
    recital.songs[1].name = savedLists[1].songs[1].name;
    await page.checkEqual("everything else is the same", savedLists, [jazz, recital]);
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("reordering is not possible with only one list", async t => {
    const page = await openBrowser(t);
    await page.openWith({ songLists: makeLists("A") });
    await page.clickInListMenu("#reorderListsBtn");
    await page.checkEqual("the panel doesn't open", await isPanelOpen(page), false);
});

test("many lists with long names on a phone", async t => {
    const page = await openBrowser(t);
    const names = Array.from({ length: 30 }, (_, index) => `List ${index + 1}${index % 3 ? "" : " with pieces for the whole orchestra and choir"}`);
    await page.openWith({ songLists: makeLists(...names) });
    await page.setSize(320, 568);
    await page.clickInListMenu("#reorderListsBtn");
    await page.check("the buttons are on the screen", await page.run(() =>
        document.getElementById("saveReorderBtn").getBoundingClientRect().bottom < innerHeight));
    await page.check("nothing is too wide", await page.run(() =>
        ["reorderDialog", "reorderList"].every(id => document.getElementById(id).scrollWidth <= document.getElementById(id).clientWidth)));
    await page.drag(HANDLE, 0, 15);
    await page.check("dragging below the visible lists scrolls along", await page.run(() => {
        const list = document.getElementById("reorderList").getBoundingClientRect();
        const row = [...document.querySelectorAll("#reorderList li")].find(row => row.dataset.listId.startsWith("id of List 1 "));
        const { top, bottom } = row.getBoundingClientRect();
        return document.getElementById("reorderList").scrollTop > 0 && top >= list.top - 1 && bottom <= list.bottom + 1;
    }));
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("reordering with Google Drive", async t => {
    const page = await openBrowser(t, { hasDrive: true });
    const { drive } = page;
    await page.openWith({ songLists: makeSongLists() });
    await page.clickDriveButton();
    const updateCount = () => drive.requests.filter(request => request.startsWith("update")).length;

    await page.clickInListMenu("#reorderListsBtn");
    await page.click("#saveReorderBtn");
    await page.waitForDriveSync();
    await page.checkEqual("nothing is saved if nothing was moved", updateCount(), 0);

    await page.click(".song-name");
    await page.type("!");
    await page.clickInListMenu("#reorderListsBtn");
    await page.drag(HANDLE, 0, 1);
    await page.click("#saveReorderBtn");
    await page.waitForDriveSync();
    await page.checkEqual("the new order is saved to Drive", drive.getSongs().lists.map(({ name }) => name), ["Jazz", "Recital"]);
    await page.checkEqual("only once, together with other edits", updateCount(), 1);

    await page.clickInListMenu("#reorderListsBtn");
    drive.setSongs({ lists: makeLists("X", "Y"), browserId: await page.run(() => getBrowserId()), saveTime: "2099-01-01T00:00:00.000Z" });
    await page.run(() => syncWithDriveAndRefreshUI());
    await page.checkEqual("the panel closes if the lists are replaced by those from Drive", [await isPanelOpen(page), await savedNames(page)],
        [false, ["X", "Y"]]);
    await page.checkEqual("there are no errors in the page", page.errors, []);
});
