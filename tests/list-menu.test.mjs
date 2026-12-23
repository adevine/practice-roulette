// The "..." menu next to the song list dropdown

import { test } from "node:test";
import { makeSongLists, openBrowser } from "./helpers.mjs";

const MENU_BUTTON = "#listMenu summary";
const isMenuOpen = page => page.run(() => document.querySelector(".menu-items").checkVisibility());
const hasFocus = (page, selector) => page.run(selector => document.activeElement.matches(selector), selector);

test("opening and closing the menu", async t => {
    const page = await openBrowser(t);
    await page.openWith({ songLists: makeSongLists() });
    await page.checkEqual("it's closed at first", await isMenuOpen(page), false);
    await page.click(MENU_BUTTON);
    await page.checkEqual("its button opens it", await isMenuOpen(page), true);
    await page.click(MENU_BUTTON);
    await page.checkEqual("and closes it", await isMenuOpen(page), false);

    await page.click(MENU_BUTTON);
    await page.pressKey("Escape");
    await page.checkEqual("Escape closes it", await isMenuOpen(page), false);
    await page.check("and leaves the focus on its button", await hasFocus(page, MENU_BUTTON));
    await page.pressKey("Enter");
    await page.checkEqual("it opens with the keyboard too", await isMenuOpen(page), true);
    await page.run(() => document.querySelector(".add-song-btn").focus());
    await page.checkEqual("moving the focus out of it closes it", await isMenuOpen(page), false);

    await page.click(MENU_BUTTON);
    await page.click("h1");
    await page.checkEqual("clicking anywhere else closes it", await isMenuOpen(page), false);
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("the items in the menu", async t => {
    const page = await openBrowser(t);
    const songLists = makeSongLists();
    songLists[0].name = "<b>Recital</b>";
    await page.openWith({ songLists });
    const listNames = async () => (await page.savedLists()).map(({ name }) => name);
    const currentName = () => page.run(() => getCurrentList().name);

    await page.checkEqual("they name the current list, never as HTML", (await page.allTexts(".menu-items button")).slice(1, 3),
        ['Rename "<b>Recital</b>"', 'Delete "<b>Recital</b>"']);

    page.promptText = "Concert";
    await page.clickInListMenu("#renameListBtn");
    await page.checkEqual("Rename renames the current list", await listNames(), ["Concert", "Jazz"]);
    await page.checkEqual("the menu shows its new name", await page.text("#renameListBtn"), 'Rename "Concert"');
    await page.checkEqual("choosing an item closes the menu", await isMenuOpen(page), false);

    page.promptText = "Folk";
    await page.clickInListMenu("#newListBtn");
    await page.checkEqual("New list adds a list and shows it", [await listNames(), await currentName()], [["Concert", "Jazz", "Folk"], "Folk"]);
    await page.checkEqual("the menu is about the new list", await page.text("#deleteListBtn"), 'Delete "Folk"');
    await page.check("the cursor is in the first song's name", await hasFocus(page, ".song-name"));

    page.dialogs.length = 0;
    await page.clickInListMenu("#deleteListBtn");
    await page.checkEqual("Delete deletes the current list", [await listNames(), await currentName()], [["Concert", "Jazz"], "Concert"]);
    await page.checkEqual("after asking first", page.dialogs.length, 1);
    await page.clickInListMenu("#deleteListBtn");
    await page.clickInListMenu("#deleteListBtn");
    await page.checkEqual("the only list can't be deleted", await listNames(), ["Jazz"]);

    await page.pressKey("Escape");
    await page.checkEqual("Escape closes the menu after clicking a disabled item too", await isMenuOpen(page), false);

    await page.run(() => document.getElementById("importPicker").addEventListener("click", event => {
        event.preventDefault(); // the browser's file window can't be closed by a test
        window.isPickerOpened = true;
    }));
    await page.clickInListMenu("#importBtn");
    await page.check("Import lists asks for a file", await page.run(() => window.isPickerOpened));
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("the buttons fit on every screen size", async t => {
    const page = await openBrowser(t);
    const songLists = makeSongLists();
    songLists[0].name = "Pieces for the summer recital with the whole orchestra and choir";
    await page.openWith({ songLists });
    await page.click(MENU_BUTTON);
    const problems = [];
    for (const width of [320, 375, 430, 500, 501, 600, 768, 1100]) {
        await page.setSize(width, 800);
        const problem = await page.run(width => {
            const getBoxes = selector => [...document.querySelectorAll(selector)].map(element => element.getBoundingClientRect());
            const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
            const listControls = getBoxes(".list-controls label, .list-controls select, .list-controls summary");
            const groups = [listControls, getBoxes(".menu-items button"), getBoxes(".actions button")];
            if (groups.flat().some(({ left, right }) => left < 0 || right > width)) return "off the screen";
            if (groups.some(boxes => boxes.some((a, i) => boxes.slice(i + 1).some(b => overlaps(a, b))))) return "overlap";
            const [label, select] = listControls;
            // the text in these buttons is 16px high, so with two lines they would be over 60px high
            if (getBoxes(".actions button").some(({ height }) => height > 50)) return "a practice button has two lines of text";
            if (label.bottom < select.top || label.height > 30) return "the list controls take up more than one line";
            return null;
        }, width);
        if (problem) problems.push(`${width}px: ${problem}`);
    }
    await page.checkEqual("everything is on the screen, and nothing overlaps", problems, []);
    await page.checkEqual("the menu stays open when the screen changes size", await isMenuOpen(page), true);
});
