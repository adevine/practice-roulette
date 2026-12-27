// Service worker for Practice Roulette: lets it be installed as an app, and keeps copies of its files so it also works
// offline once it has been opened online. Registered by index.html.
//
// It is "network first", like those of the sister apps: whenever the network is available, every file is fetched fresh
// (checking with the server even if the browser has a recent copy), and a copy is saved. The saved copies are only used
// when the network can't be reached. So a new version of the site reaches people as soon as it is pushed, with no
// version numbers to update here, and the offline copy is simply whatever was last fetched.
//
// This is only about the app's own files. Song lists and attached files are stored by index.html, and don't pass
// through here. Neither does anything sent to or from Google.

// the name of the saved copies (the "cache"). It must differ from the names used by the sister apps ("tuner" and
// "call-and-response"), as all apps on www.alexdevine.com share the same caches.
const CACHE_NAME = "practiceRoulette";

// the files saved straight away when the service worker is installed, so the app works offline even if it is opened
// offline before every file has been fetched. Add any new files the page needs here.
const FILES = [
    "./",
    "index.html",
    "google-drive.js",
    "manifest.webmanifest",
    "images/icon-192.png",
    "images/icon-512.png",
    "images/apple-touch-icon.png",
    "images/google-drive.png",
    "media/bell-notification-933.wav"
];

// when first installed (or when this file changes): save copies of all the files, and start working straight away
self.addEventListener("install", event => {
    event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(FILES)));
    self.skipWaiting();
});

// take charge of any pages that are already open, without waiting for them to be reloaded
self.addEventListener("activate", event => {
    event.waitUntil(self.clients.claim());
});

// every request the page makes for one of the app's own files
self.addEventListener("fetch", event => {
    const request = event.request;
    if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) {
        return; // let the browser handle anything else as normal, e.g. Google Drive
    }
    event.respondWith(getFile(event));
});

// Returns the response for a request: fetches the file fresh and saves a copy, or uses the saved copy when offline
async function getFile(event) {
    const request = event.request;
    const cache = await caches.open(CACHE_NAME);
    try {
        // "no-cache" checks with the server even if the browser has a recent copy of the file. The URL is used rather
        // than the request itself, as a page request can't be copied with different options.
        const response = await fetch(request.url, { cache: "no-cache" });
        if (response.ok) {
            event.waitUntil(cache.put(request.url, response.clone()));
        }
        return response;
    } catch (error) {
        // offline: use the saved copy (ignoring anything after a "?" in the address)
        const savedCopy = await cache.match(request.url, { ignoreSearch: true });
        if (!savedCopy) {
            throw error;
        }
        return savedCopy;
    }
}
