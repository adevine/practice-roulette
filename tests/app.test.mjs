// Installing the page as an app (manifest.webmanifest), and using it offline (service-worker.js)

import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { makeSongLists, openBrowser } from "./helpers.mjs";

const REPO_FOLDER = path.join(import.meta.dirname, "..");

// Opens the page, and waits until its service worker has saved copies of the app's files
async function openInstalledPage(page, savedData = {}) {
    await page.openWith(savedData);
    await page.waitFor(() => navigator.serviceWorker.controller?.state === "activated");
}

test("installing the page as an app", async t => {
    const page = await openBrowser(t);
    await openInstalledPage(page);
    await page.checkEqual("Chrome can install it", await page.installProblems(), []);

    const manifest = JSON.parse(fs.readFileSync(path.join(REPO_FOLDER, "manifest.webmanifest")));
    const icons = [...manifest.icons, { src: "images/apple-touch-icon.png", sizes: "180x180" }];
    const actualSizes = await page.run(icons => Promise.all(icons.map(async ({ src }) => {
        const image = new Image();
        image.src = src;
        await image.decode();
        return `${image.naturalWidth}x${image.naturalHeight}`;
    })), icons);
    await page.checkEqual("the icons have the right sizes", actualSizes, icons.map(({ sizes }) => sizes));

    const appleTitle = await page.run(() => document.querySelector("meta[name=apple-mobile-web-app-title]").content);
    await page.checkEqual("the name is the same on iPhones", appleTitle, manifest.short_name);
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("saved copies of the app's files", async t => {
    const page = await openBrowser(t);
    await openInstalledPage(page);
    const missingFiles = await page.run(async () => {
        const manifest = await (await fetch("manifest.webmanifest")).json();
        const addresses = [
            location.href,
            ...[...document.querySelectorAll("link[href], script[src], img[src], audio[src]")].map(({ href, src }) => href ?? src),
            ...manifest.icons.map(({ src }) => new URL(src, location).href)
        ].filter(address => new URL(address).origin === location.origin);
        const cache = await caches.open("practiceRoulette");
        const saved = (await cache.keys()).map(({ url }) => url);
        return addresses.filter(address => !saved.includes(address));
    });
    await page.checkEqual("every file the page uses is saved", missingFiles, []);
    await page.checkEqual("they are stored under the app's own name", await page.run(() => caches.keys()), ["practiceRoulette"]);

    // as if the page was changed on the server since the copy was saved
    await page.run(async () => (await caches.open("practiceRoulette")).put(location.href, new Response("old version")));
    await page.reload();
    await page.checkEqual("the newest page is shown when online", await page.text("h1"), "Practice Roulette");
    await page.waitFor(async () =>
        (await (await caches.match(location.href)).text()).includes("<h1>Practice Roulette</h1>"));
    await page.check("the saved copy is replaced by the newest page", true);
});

test("using the app offline", async t => {
    const page = await openBrowser(t);
    await openInstalledPage(page, { songLists: makeSongLists() });
    page.goOffline();
    await page.reload();

    const names = () => page.run(() => [...document.querySelectorAll(".song-name")].map(({ value }) => value));
    await page.checkEqual("the song list is shown", await names(), ["Minuet", "Csardas"]);
    await page.click(".actions button");
    await page.check("a song can be picked", /^You should practice/.test(await page.text("#result")));

    await page.waitFor(() => document.getElementById("bellSound").duration > 0);
    const isBellPlaying = await page.run(async () => {
        const bell = document.getElementById("bellSound");
        await bell.play();
        return !bell.paused;
    });
    await page.check("the bell rings", isBellPlaying);
    await page.checkEqual("there are no errors in the page", page.errors, []);
});

test("coming back online after the app was opened offline", async t => {
    const page = await openBrowser(t, { hasDrive: true });
    const songLists = makeSongLists();
    await page.openWith({
        songLists,
        saveTime: "2026-01-01T00:00:00.000Z",
        gat: "test-token",
        gdriveTokenExpiresAt: "2099-01-01T00:00:00.000Z"
    });
    await page.checkEqual("nothing is in Drive yet", page.drive.getSongs(), null);
    // Google's sign-in script can't be loaded in the tests, as if offline. Pretend that it can be when it's tried again.
    await page.run(() => {
        gdriveTokenClient = null;
        window.triedScripts = [];
        document.head.append = script => {
            window.triedScripts.push(script.src);
            script.onload();
        };
        window.dispatchEvent(new Event("online"));
    });
    await page.waitForDriveSync();
    await page.checkEqual("Google's sign-in script is loaded again", await page.run(() => window.triedScripts),
        ["https://accounts.google.com/gsi/client"]);
    await page.checkEqual("changes made while offline are saved to Drive", page.drive.getSongs()?.lists, songLists);
    await page.checkEqual("there are no errors in the page", page.errors, []);
});
