// Picking songs, the practice timer, and the attachments of the picked song

import { test } from "node:test";
import { makeSongLists, openBrowser } from "./helpers.mjs";

const PICK_BUTTON = ".actions button";
const LINKS = [
    { id: "video", type: "link", name: "Video", url: "https://example.com/" },
    { id: "bad", type: "link", name: "<b>Bad</b>", url: "javascript:alert(1)" }
];

// Makes the page always pick the first (0) or last (0.99) song instead of a random one
const setRandomNumber = (page, number) => page.run(number => { Math.random = () => number; }, number);
const FIRST = 0;
const LAST = 0.99;

const pickedAttachments = page => page.allTexts("#pickedAttachments .attachment-name");

test("picking a song", async t => {
    const page = await openBrowser(t);
    await page.openWith({ songLists: makeSongLists(LINKS) });
    await page.openAttachments();
    await page.addFiles("page.png", "silence.mp3");
    await page.pressKey("Escape");

    await setRandomNumber(page, FIRST);
    await page.click(PICK_BUTTON);
    await page.waitFor(() => document.querySelector("#pickedAttachments audio"));
    await page.checkEqual("shows the song", await page.text("#result"), 'You should practice "Minuet"');
    await page.checkEqual("shows its attachments", await pickedAttachments(page), ["Video", "<b>Bad</b>", "page", "silence"]);
    await page.checkEqual("an unsafe address is not shown as a link", await page.allTexts("#pickedAttachments a"), ["Video", "page"]);
    const icons = await page.run(() => [...document.querySelectorAll("#pickedAttachments .attachment-name")].map(item => {
        const icon = item.querySelector(".attachment-type-icon");
        return icon && [icon.previousSibling.textContent, icon.getAttribute("aria-label"),
            document.querySelector(icon.querySelector("use").getAttribute("href")).id];
    }));
    await page.checkEqual("an icon after each name shows its type, except for an unsafe address", icons,
        [["Video", "link", "linkIcon"], null, ["page", "document", "documentIcon"], ["silence", "audio", "audioIcon"]]);
    await page.click("#pickedAttachments a", 1);
    await page.check("images open over the page", await page.run(() => document.getElementById("imageDialog").open));
    await page.pressKey("Escape");

    await page.openAttachments(0);
    await page.click("#linkUrl");
    await page.type("example.com");
    await page.pressKey("Enter");
    await page.check("an attachment added to the picked song is shown", (await pickedAttachments(page)).includes("example.com"));
    await page.click("#attachmentList .delete-btn", 0);
    await page.check("a removed one is hidden", !(await pickedAttachments(page)).includes("Video"));
    await page.pressKey("Escape");
    await page.click(".row-actions .delete-btn", 0);
    await page.checkEqual("deleting the picked song hides its attachments", await pickedAttachments(page), []);

    await page.click(PICK_BUTTON);
    await page.checkEqual("a song without attachments shows none",
        [await page.text("#result"), await pickedAttachments(page)], ['You should practice "Csardas"', []]);
    await page.run(() => switchToList("jazz"));
    await page.checkEqual("switching lists clears the picked song", await page.text("#result"), "");
    await page.click(PICK_BUTTON);
    await page.checkEqual("a message says when there are no songs", await page.text("#result"), "Add some songs below first");
    await page.run(() => {
        document.querySelector(".song-name").value = "Paused";
        document.querySelector(".priority").value = 0;
    });
    await page.click(PICK_BUTTON);
    await page.checkEqual("another message says when all songs have priority 0", await page.text("#result"), "No songs to choose from!");

    const shareOfPicks = await page.run(() => {
        // a simple random number generator that always gives the same numbers, so that this test can't fail by chance
        let seed = 42;
        Math.random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
        const songs = [{ name: "often", priority: 3 }, { name: "rarely", priority: 1 }];
        const picks = Array.from({ length: 8000 }, () => weightedRandomChoice(songs).name);
        return picks.filter(name => name === "often").length / picks.length;
    });
    await page.check("priority 3 is picked three times as often as priority 1", Math.abs(shareOfPicks - 0.75) < 0.03, shareOfPicks);

    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("the practice timer", async t => {
    const page = await openBrowser(t);
    await page.openWith({ songLists: makeSongLists() });
    await page.openAttachments();
    await page.addFiles("silence.mp3");
    await page.pressKey("Escape");

    // ends the current practice period, and waits until the next one has started
    const finishPeriod = async () => {
        await page.run(() => { practiceEndTime = 0; });
        await page.waitFor(() => practiceEndTime > 0);
    };
    const isPlaying = () => page.run(() => !player.paused && player.isConnected);

    await setRandomNumber(page, FIRST);
    page.promptText = "5"; // minutes
    await page.click(PICK_BUTTON, 1);
    await page.waitFor(() => document.querySelector("#pickedAttachments audio"));
    await page.run(async () => {
        window.player = document.querySelector("#pickedAttachments audio");
        player.loop = true;
        await player.play();
    });
    const message = await page.text("#result");
    await page.check("the message shows the time left", /^You should practice "Minuet" for the next [45]:\d\d minutes$/.test(message), message);
    await page.waitFor(message => document.getElementById("result").textContent !== message, message);
    await page.check("audio keeps playing during the countdown", await isPlaying());

    await finishPeriod();
    await page.check("audio keeps playing when the same song is picked again", await isPlaying());
    await setRandomNumber(page, LAST);
    await finishPeriod();
    await page.check("audio stops when another song is picked", !await isPlaying());
    await page.check("the other song is shown", (await page.text("#result")).startsWith('You should practice "Csardas" for'));

    await page.run(() => stopPracticeTimer());
    await page.checkEqual("stopping the timer clears the song", await page.text("#result"), "");

    await page.run(() => switchToList("jazz"));
    await page.click(PICK_BUTTON, 1);
    await page.run(() => updateCountdown());
    await page.checkEqual("a message says when there are no songs", await page.text("#result"), "Add some songs below first");
    await page.run(() => { document.querySelector(".song-name").value = "Added later"; });
    await finishPeriod();
    await page.check("a song added later is picked", (await page.text("#result")).includes('"Added later"'), await page.text("#result"));

    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("the practice area with a long song list", async t => {
    const page = await openBrowser(t);
    const songLists = makeSongLists(LINKS);
    songLists[0].songs.push(...Array.from({ length: 100 }, (_, i) =>
        ({ id: `song${i}`, name: `Song ${i}`, priority: 1, attachments: [] })));
    await page.openWith({ songLists });
    await setRandomNumber(page, FIRST);
    page.promptText = "5"; // minutes

    // which of these aren't completely on the screen, without scrolling, or aren't above the songs
    const findProblems = selectors => page.run(selectors => {
        window.scrollTo(0, 0);
        const tableTop = document.getElementById("songTable").getBoundingClientRect().top;
        return selectors.filter(selector => [...document.querySelectorAll(selector)].some(element => {
            const { top, bottom, height } = element.getBoundingClientRect();
            return height === 0 || top < 0 || bottom > window.innerHeight || bottom > tableTop;
        }) || !document.querySelector(selector));
    }, selectors);

    for (const [device, width, height] of [["computer", 1100, 700], ["phone", 375, 667]]) {
        await page.setSize(width, height);
        await page.checkEqual(`on a ${device}, the practice buttons are on the screen, above the songs`,
            await findProblems([".actions button"]), []);
        await page.click(PICK_BUTTON, 1);
        await page.checkEqual(`on a ${device}, so are the picked song, its attachments and the Stop Timer button`,
            await findProblems(["#result", "#pickedAttachments .attachment-name", ".stop-timer-btn"]), []);
        await page.click(".stop-timer-btn");
        await page.checkEqual(`on a ${device}, nothing is left of them after stopping the timer`,
            await page.run(() => ["result", "pickedAttachments", "timer-controls"].filter(id => document.getElementById(id).offsetHeight > 0)), []);
    }
    await page.checkEqual("there are no errors in the page", page.errors, []);
});
