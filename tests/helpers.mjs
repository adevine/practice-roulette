// Shared code for the tests: opens the page in a hidden copy of Chrome, and clicks, types and looks around in it like a
// user would. It controls Chrome through its built-in DevTools protocol, so no test libraries are needed.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { startFakeDrive } from "./fake-drive.mjs";

const REPO_FOLDER = path.join(import.meta.dirname, "..");
export const SAMPLE_FILES_FOLDER = path.join(import.meta.dirname, "sample-files");

const CHROME_PATHS = [
    process.env.CHROME_PATH, // set this if Chrome isn't found
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium"
];

const CONTENT_TYPES = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".png": "image/png",
    ".wav": "audio/wav",
    ".webmanifest": "application/manifest+json"
};

// How long Chrome may take to answer, in milliseconds. Very rarely it gets stuck when it starts, because of a problem in
// macOS, and the tests would otherwise wait forever.
const COMMAND_TIMEOUT = 20000;

export const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

// Serves the files in this repo, as GitHub Pages would. Also has an empty page at /blank, used to set up saved data
// before the real page opens.
export async function startWebServer() {
    const server = http.createServer((request, response) => {
        const urlPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
        if (urlPath === "/blank") {
            response.setHeader("Content-Type", "text/html");
            response.end("<!DOCTYPE html>");
            return;
        }
        const filePath = path.join(REPO_FOLDER, urlPath === "/" ? "index.html" : urlPath);
        if (!filePath.startsWith(REPO_FOLDER) || !fs.existsSync(filePath)) {
            response.statusCode = 404;
            response.end();
            return;
        }
        response.setHeader("Content-Type", CONTENT_TYPES[path.extname(filePath)] ?? "application/octet-stream");
        response.end(fs.readFileSync(filePath));
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const url = `http://localhost:${server.address().port}`;
    return { url, stop: () => { server.closeAllConnections(); server.close(); } };
}

// Starts Chrome with a new, empty profile that is deleted afterwards, so your own Chrome isn't affected
async function startChrome() {
    const chromePath = CHROME_PATHS.find(chromePath => chromePath && fs.existsSync(chromePath));
    assert.ok(chromePath, "Chrome was not found. Set the CHROME_PATH environment variable to where it is.");

    const profileFolder = fs.mkdtempSync(path.join(os.tmpdir(), "practice-roulette-test-"));
    const chrome = spawn(chromePath, [
        "--headless=new",
        "--remote-debugging-port=0", // picks any free port
        "--no-first-run",
        // Use a pretend speaker. With --mute-audio instead, running the tests many times can leave the Mac's audio service
        // (coreaudiod) with hundreds of open sessions, which keep it very busy until it's restarted.
        "--disable-audio-output",
        "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost", // no access to the internet
        `--user-data-dir=${profileFolder}`,
        "about:blank"
    ], { stdio: ["ignore", "ignore", "pipe"] });

    // Chrome prints the address for controlling it when it's ready
    const host = await new Promise((resolve, reject) => {
        let output = "";
        chrome.stderr.on("data", data => {
            output += data;
            const match = output.match(/ws:\/\/([^/]+)\//);
            if (match) {
                resolve(match[1]);
            }
        });
        setTimeout(() => reject(new Error(`Chrome did not start: ${output}`)), 20000).unref();
    });

    const stop = async () => {
        const hasExited = new Promise(resolve => chrome.once("exit", resolve));
        chrome.kill();
        const forceExit = setTimeout(() => chrome.kill("SIGKILL"), 5000); // in case Chrome is stuck
        await hasExited;
        clearTimeout(forceExit);
        fs.rmSync(profileFolder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    };
    return { host, stop };
}

// Opens a browser for a test, and closes it when the test ends. Returns an object with everything a test needs to use
// the page and to check what it did. With { hasDrive: true }, it can connect to a fake Google Drive, page.drive.
export async function openBrowser(test, { hasDrive = false } = {}) {
    const webServer = await startWebServer();
    test.after(webServer.stop);
    const chrome = await startChrome();
    test.after(chrome.stop);

    const tabs = async () => (await fetch(`http://${chrome.host}/json`, { signal: AbortSignal.timeout(COMMAND_TIMEOUT) })).json();
    const tab = (await tabs()).find(({ type }) => type === "page");
    const socket = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise(resolve => socket.onopen = resolve);
    test.after(() => socket.close());

    let lastCommandId = 0;
    const waitingCommands = new Map();
    let onPageLoaded = null;
    let finishedDownloads = 0; // not read by a test yet
    let googleScript = null; // what is loaded instead of Google's script, or null if Google can't be reached

    // Sends a DevTools protocol command to Chrome, see https://chromedevtools.github.io/devtools-protocol/
    const send = (method, params = {}) => new Promise((resolve, reject) => {
        lastCommandId++;
        const timer = setTimeout(() => reject(new Error(`Chrome is stuck (no answer to ${method}). Run the test again.`)), COMMAND_TIMEOUT);
        waitingCommands.set(lastCommandId, {
            resolve: result => { clearTimeout(timer); resolve(result); },
            reject: error => { clearTimeout(timer); reject(error); }
        });
        socket.send(JSON.stringify({ id: lastCommandId, method, params }));
    });

    // Chooses files in a file picker, given their full paths
    const chooseFiles = async (selector, filePaths) => {
        const { root } = await send("DOM.getDocument");
        const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector });
        await send("DOM.setFileInputFiles", { nodeId, files: filePaths });
    };

    // Creates a folder that is deleted when the test ends
    const createTemporaryFolder = () => {
        const folder = fs.mkdtempSync(path.join(os.tmpdir(), "practice-roulette-test-"));
        test.after(() => fs.rmSync(folder, { recursive: true }));
        return folder;
    };
    const downloadFolder = createTemporaryFolder();
    const importFolder = createTemporaryFolder();

    const page = {
        drive: null,
        dialogs: [],         // the text of every alert, confirm and prompt shown so far
        errors: [],          // every JavaScript error in the page so far
        acceptDialogs: true, // whether to click OK or Cancel in them
        promptText: "",      // what to type into prompts

        // Runs a function inside the page and returns its result. It can use everything in index.html's script, but
        // nothing from the test, except for any arguments passed after it.
        async run(pageFunction, ...args) {
            const expression = `(${pageFunction})(...${JSON.stringify(args)})`;
            const { result, exceptionDetails } =
                await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
            if (exceptionDetails) {
                throw new Error(`Error in page: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
            }
            return result.value;
        },

        // Waits until a function inside the page returns something true
        async waitFor(pageFunction, ...args) {
            for (let i = 0; i < 100; i++) {
                if (await page.run(pageFunction, ...args)) {
                    return;
                }
                await sleep(50);
            }
            throw new Error(`Waited 5 seconds in vain for: ${pageFunction}`);
        },

        async goTo(urlPath) {
            const isLoaded = new Promise(resolve => onPageLoaded = resolve);
            await send("Page.navigate", { url: webServer.url + urlPath });
            await isLoaded;
        },

        reload: () => page.goTo("/"),

        // Opens the page as a browser that only has the given data in its local storage, e.g. { songLists: [...] }
        async openWith(savedData = {}, urlPath = "/") {
            await page.goTo("/blank");
            await page.run(async savedData => {
                localStorage.clear();
                Object.entries(savedData).forEach(([key, value]) =>
                    localStorage.setItem(key, typeof value === "string" ? value : JSON.stringify(value)));
                await new Promise((resolve, reject) => {
                    const request = indexedDB.deleteDatabase("practiceRoulette");
                    request.onsuccess = resolve;
                    request.onerror = reject;
                });
            }, savedData);
            await page.goTo(urlPath);
        },

        // Stops the web server, so that the page can't reach its files any more, as if offline
        goOffline: () => webServer.stop(),

        // What Chrome thinks is missing before the page can be installed as an app
        installProblems: async () => (await send("Page.getInstallabilityErrors")).installabilityErrors,

        // Clicks the middle of an element. If several match the selector, the index says which one, starting at 0.
        async click(selector, index = 0) {
            const position = await page.run((selector, index) => {
                const element = document.querySelectorAll(selector)[index];
                if (!element) {
                    throw new Error(`Nothing to click for ${selector} number ${index}`);
                }
                element.scrollIntoView({ block: "center" });
                const { x, y, width, height } = element.getBoundingClientRect();
                return { x: x + width / 2, y: y + height / 2 };
            }, selector, index);
            for (const type of ["mousePressed", "mouseReleased"]) {
                await send("Input.dispatchMouseEvent", { type, ...position, button: "left", clickCount: 1 });
            }
            await sleep(50);
        },

        // Drags the middle of one element to the middle of another, with several matches as in click
        async drag(selector, fromIndex, toIndex) {
            const [from, to] = await page.run((selector, ...indexes) => indexes.map(index => {
                const { x, y, width, height } = document.querySelectorAll(selector)[index].getBoundingClientRect();
                return { x: x + width / 2, y: y + height / 2 };
            }), selector, fromIndex, toIndex);
            // go slightly past the middle, in the same direction
            const end = { x: to.x, y: to.y + 3 * Math.sign(to.y - from.y) };
            const halfway = { x: (from.x + end.x) / 2, y: (from.y + end.y) / 2 };
            await send("Input.dispatchMouseEvent", { type: "mousePressed", ...from, button: "left", clickCount: 1 });
            for (const position of [halfway, end]) {
                await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...position, button: "left", buttons: 1 });
            }
            await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...end, button: "left", clickCount: 1 });
            await sleep(50);
        },

        // Opens the "..." menu next to the song list dropdown, and clicks one of its items
        async clickInListMenu(selector) {
            await page.click("#listMenu summary");
            await page.click(selector);
        },

        // Types into whatever has the focus
        type: text => send("Input.insertText", { text }),

        async pressKey(key) {
            const keyCode = { Enter: 13, Escape: 27, ArrowUp: 38, ArrowDown: 40 }[key];
            const params = { key, code: key, windowsVirtualKeyCode: keyCode };
            await send("Input.dispatchKeyEvent", { type: "keyDown", ...params, text: key === "Enter" ? "\r" : undefined });
            await send("Input.dispatchKeyEvent", { type: "keyUp", ...params });
            await sleep(50);
        },

        // Chooses files in the attachments panel, and waits until they have been added or refused. They are the names of
        // files in the sample-files folder, or full paths.
        async addFiles(...fileNames) {
            await chooseFiles("#filePicker", fileNames.map(fileName => path.resolve(SAMPLE_FILES_FOLDER, fileName)));
            await page.waitFor(() => document.getElementById("filePicker").files.length === 0
                && !document.getElementById("addFileBtn").disabled);
        },

        // Imports a file with the given contents (text or a Buffer), and waits until that's finished
        async importFile(fileName, contents) {
            const filePath = path.join(importFolder, fileName);
            fs.writeFileSync(filePath, contents);
            await chooseFiles("#importPicker", [filePath]);
            await page.waitFor(() => document.getElementById("importPicker").files.length === 0
                && !document.getElementById("importBtn").disabled);
        },

        openAttachments: (rowIndex = 0) => page.click(".attachments-btn", rowIndex),
        isAttachmentsPanelOpen: () => page.run(() => document.getElementById("attachmentsDialog").open),

        text: (selector, index = 0) =>
            page.run((selector, index) => document.querySelectorAll(selector)[index].textContent, selector, index),
        allTexts: selector =>
            page.run(selector => [...document.querySelectorAll(selector)].map(element => element.textContent), selector),
        count: selector => page.run(selector => document.querySelectorAll(selector).length, selector),

        // The song lists as saved in local storage, and the attachments of one of their songs
        savedLists: () => page.run(() => JSON.parse(localStorage.getItem("songLists"))),
        savedAttachments: async (listIndex = 0, songIndex = 0) =>
            (await page.savedLists())[listIndex].songs[songIndex].attachments,
        // The attachment ids of all files stored in the browser
        storedFileIds: () => page.run(() => useFileStore("readonly", store => store.getAllKeys())),

        // From now on, Google can be reached, but it's the fake one from fake-google.js. With { isReachable: false }, it's as
        // if the browser is offline, which is also the case without { hasDrive: true }.
        async setUpFakeGoogle({ isReachable = true } = {}) {
            googleScript = isReachable ? fs.readFileSync(path.join(import.meta.dirname, "fake-google.js")) : null;
            await send("Fetch.enable", { patterns: [{ urlPattern: "https://accounts.google.com/*" }] });
        },

        // Clicks the Google Drive button, and waits until everything has been synced
        async clickDriveButton() {
            await page.click("#gdriveBtn");
            await sleep(100);
            await page.waitForDriveSync();
        },
        async waitForDriveSync() {
            // one sync can start another, so check a few times
            for (let i = 0; i < 6; i++) {
                await sleep(50);
                await page.run(() => fileSyncQueue);
            }
        },

        // How many files the page has downloaded since the last waitForDownload()
        downloadCount: () => fs.readdirSync(downloadFolder).length,

        // Waits until the page has downloaded a file, and returns its { name, contents }. The file is then deleted, so that
        // this can be used again for the next download.
        async waitForDownload() {
            for (let i = 0; i < 100; i++) {
                // only look for the file when Chrome says that it's complete, as there is an empty one with its name before that
                if (finishedDownloads > 0) {
                    finishedDownloads--;
                    const [name] = fs.readdirSync(downloadFolder).filter(name => !name.startsWith("."));
                    const filePath = path.join(downloadFolder, name);
                    const contents = fs.readFileSync(filePath);
                    fs.rmSync(filePath);
                    return { name, contents };
                }
                await sleep(50);
            }
            throw new Error("Waited 5 seconds in vain for a download");
        },

        // Changes the size of the window, e.g. to that of a phone
        setSize: (width, height) =>
            send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 500 }),

        // Saves a picture of the page, for looking at it yourself while working on a test
        async saveScreenshot(filePath) {
            const { data } = await send("Page.captureScreenshot", { format: "png" });
            fs.writeFileSync(filePath, Buffer.from(data, "base64"));
        },

        tabUrls: async () => (await tabs()).map(({ url }) => url),

        // Checks are reported one by one, and the test carries on after a failed one
        check: (name, isOk, details = "") =>
            test.test(name, () => assert.ok(isOk, `This is not true. ${details && JSON.stringify(details, null, 4)}`)),
        checkEqual: (name, actual, expected) =>
            test.test(name, () => assert.deepEqual(actual, expected))
    };

    socket.onmessage = event => {
        const { id, method, params, result, error } = JSON.parse(event.data);
        if (id) {
            const { resolve, reject } = waitingCommands.get(id);
            error ? reject(new Error(error.message)) : resolve(result);
        } else if (method === "Page.loadEventFired") {
            onPageLoaded?.();
        } else if (method === "Runtime.exceptionThrown") {
            page.errors.push(params.exceptionDetails.exception?.description);
        } else if (method === "Browser.downloadProgress" && params.state === "completed") {
            finishedDownloads++;
        } else if (method === "Fetch.requestPaused") {
            const { requestId } = params;
            if (googleScript) {
                send("Fetch.fulfillRequest", { requestId, responseCode: 200, body: googleScript.toString("base64"),
                    responseHeaders: [{ name: "Content-Type", value: "text/javascript" }] });
            } else {
                send("Fetch.failRequest", { requestId, errorReason: "InternetDisconnected" });
            }
        } else if (method === "Page.javascriptDialogOpening") {
            page.dialogs.push(params.message);
            send("Page.handleJavaScriptDialog", { accept: page.acceptDialogs, promptText: page.promptText });
        }
    };
    await send("Page.enable");
    await send("Runtime.enable");
    await page.setSize(900, 900);
    await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloadFolder, eventsEnabled: true });

    if (hasDrive) {
        page.drive = await startFakeDrive();
        test.after(page.drive.stop);
        await page.setUpFakeGoogle();
        // runs before the page's own script: sends requests for Google Drive to the fake one
        await send("Page.addScriptToEvaluateOnNewDocument", { source: `{
            const realFetch = window.fetch;
            window.fetch = (url, options) => realFetch(String(url).replace("https://www.googleapis.com", "${page.drive.url}"), options);
        }` });
    }
    return page;
}

// Two song lists to start with: "Recital" with the songs "Minuet" and "Csardas", and "Jazz" with no songs. The
// attachments, if any, are for Minuet.
export function makeSongLists(attachments = []) {
    return [
        {
            id: "recital",
            name: "Recital",
            songs: [
                { id: "minuet", name: "Minuet", priority: 50, attachments },
                { id: "csardas", name: "Csardas", priority: 20, attachments: [] }
            ]
        },
        { id: "jazz", name: "Jazz", songs: [] }
    ];
}

export const isUuid = text => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(text);
