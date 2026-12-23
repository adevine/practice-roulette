// Song lists: upgrading data saved by older versions, editing, moving and deleting songs, and export and import

import { test } from "node:test";
import { isUuid, makeSongLists, openBrowser } from "./helpers.mjs";

const SAVE_TIME = "2026-01-01T00:00:00.000Z";
const LINK = { id: "video", type: "link", name: "Video", url: "https://example.com/" };

test("songs saved by older versions", async t => {
    const page = await openBrowser(t);

    // before attachments existed, songs only had a name and priority
    await page.openWith({
        songLists: [
            { id: "one", name: "One", songs: [{ name: 'A "quoted" <b>name</b>', priority: 5 }, { name: "B", priority: 2 }] },
            { id: "two", name: "Two", songs: [{ name: "C", priority: 1 }] }
        ],
        saveTime: SAVE_TIME
    });
    const lists = await page.savedLists();
    const songs = lists.flatMap(list => list.songs);
    await page.check("every song gets an id", songs.every(song => isUuid(song.id)), songs);
    await page.checkEqual("the ids are all different", new Set(songs.map(song => song.id)).size, 3);
    await page.checkEqual("every song gets an empty attachments array", songs.map(song => song.attachments), [[], [], []]);
    await page.checkEqual("names and priorities stay the same", songs.map(({ name, priority }) => [name, priority]),
        [['A "quoted" <b>name</b>', 5], ["B", 2], ["C", 1]]);
    await page.checkEqual("the save time stays the same", await page.run(() => localStorage.saveTime), SAVE_TIME);
    await page.reload();
    await page.checkEqual("the ids stay the same after reloading", await page.savedLists(), lists);

    // before multiple lists existed, there was a single array of songs
    await page.openWith({ songs: [{ name: "Old", priority: 3 }] });
    const [list] = await page.savedLists();
    await page.checkEqual("a single array of songs becomes the default list", list.name, "Default Song List");
    await page.check("its songs are upgraded too", list.songs[0].name === "Old" && isUuid(list.songs[0].id), list);

    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("new users", async t => {
    const page = await openBrowser(t);
    await page.openWith();
    await page.checkEqual("start with one empty row", await page.count(".song-name"), 1);
    await page.check("have nothing to export", await page.run(() => document.getElementById("exportBtn").disabled));
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("changing songs", async t => {
    const page = await openBrowser(t);
    await page.openWith({ songLists: makeSongLists([LINK]) });

    // sets the text boxes of a row, without saving yet
    const editRow = (index, name, priority) => page.run((index, name, priority) => {
        const row = document.querySelectorAll("#songTable tbody tr")[index];
        row.querySelector(".song-name").value = name;
        row.querySelector(".priority").value = priority;
    }, index, name, priority);
    const save = () => page.run(() => saveSongTable());
    const songsInList = async index => (await page.savedLists())[index].songs;

    await editRow(0, "Minuet in G", 9);
    await save();
    await page.checkEqual("editing a song keeps its id and attachments", (await songsInList(0))[0],
        { id: "minuet", name: "Minuet in G", priority: 9, attachments: [LINK] });

    await editRow(0, "", 9);
    await editRow(1, "", 20);
    await save();
    await save();
    await page.checkEqual("with blank names, only songs with attachments are kept, with their last name",
        (await songsInList(0)).map(song => song.name), ["Minuet in G"]);
    await editRow(0, "Minuet", 9);
    await editRow(1, "Czardas", 20);
    await save();
    await page.checkEqual("typing the names again keeps the same ids",
        (await songsInList(0)).map(({ id, name }) => [id, name]), [["minuet", "Minuet"], ["csardas", "Czardas"]]);

    await editRow(0, "Renamed", 9);
    await page.run(() => {
        const select = document.querySelector(".move-control select");
        select.value = "jazz";
        moveSongRow(select);
    });
    await page.checkEqual("moving a song keeps its id, attachments and unsaved changes", await songsInList(1),
        [{ id: "minuet", name: "Renamed", priority: 9, attachments: [LINK] }]);
    await page.checkEqual("a moved song is no longer in its old list", (await songsInList(0)).map(song => song.id), ["csardas"]);

    await page.click(".add-song-btn");
    await page.type("New song");
    await save();
    const newSong = (await songsInList(0))[1];
    await page.check("a new song has an id, priority 1 and no attachments",
        newSong.name === "New song" && isUuid(newSong.id) && newSong.priority === 1 && newSong.attachments.length === 0, newSong);

    await page.click(".row-actions .delete-btn", 0);
    await page.checkEqual("deleting a song without attachments doesn't ask first", page.dialogs, []);
    await page.checkEqual("the deleted song is gone", (await songsInList(0)).map(song => song.name), ["New song"]);

    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("export and import", async t => {
    const page = await openBrowser(t);
    await page.openWith({ songLists: makeSongLists([LINK]) });
    const encodedLists = await page.run(() => {
        // the export button opens an email, so catch that and find the link in it
        let emailAddress;
        window.open = address => emailAddress = address;
        exportAllLists();
        return decodeURIComponent(emailAddress).match(/songLists=([\w-]+)/)[1];
    });
    await page.checkEqual("export only has names and priorities", JSON.parse(Buffer.from(encodedLists, "base64url")), [
        { name: "Recital", songs: [{ name: "Minuet", priority: 50 }, { name: "Csardas", priority: 20 }] },
        { name: "Jazz", songs: [] }
    ]);

    await page.openWith({}, `/?songLists=${encodedLists}`);
    const lists = await page.savedLists();
    await page.checkEqual("import adds all lists", lists.map(list => list.name), ["Recital", "Jazz"]);
    await page.check("imported songs get new ids and no attachments",
        lists[0].songs.every(song => isUuid(song.id) && song.attachments.length === 0), lists);

    await page.checkEqual("there are no errors in the page", page.errors, []);
});
