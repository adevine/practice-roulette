// A small stand-in for Google Drive, so that the tests never touch a real account. It runs in Node rather than in the
// page, so its files are still there when a test switches to another "browser".

import http from "node:http";

const SONGS_FILE_NAME = "test-songs.json"; // the name on localhost, see getDriveFileName() in google-drive.js
const PAUSE_MS = 500; // how long requests take when the fake Drive is slow

// Starts the fake Drive, and returns an object for looking at its files and for making it misbehave
export async function startFakeDrive() {
    let nextId = 1;
    const uploads = new Map(); // uploads that were started but not finished: { fileId, name, parents } by upload id

    const drive = {
        files: new Map(), // each { name, parents, contents, type, createdTime }, by Drive file id
        requests: [],     // what was asked for so far, e.g. "download test-attachment-123"
        isFull: false,    // when true, uploading new files fails because there's no space left
        isBroken: false,  // when true, every request fails
        isSlow: false,    // when true, every request takes a while
        isTransferSlow: false, // when true, only sending and receiving the contents of files does
        pageSize: 1000,   // the most files returned in one page of the file list

        addFile(name, contents, id = `file${nextId++}`) {
            drive.files.set(id, { name, contents: Buffer.from(contents), createdTime: new Date(1.7e12 + nextId * 1000).toISOString() });
            return id;
        },
        // Replaces songs.json, as if it was saved by another browser (or this one, depending on the browserId)
        setSongs(data) {
            const existingId = [...drive.files.keys()].find(id => drive.files.get(id).name === SONGS_FILE_NAME);
            drive.addFile(SONGS_FILE_NAME, JSON.stringify(data), existingId);
        },
        getSongs() {
            const file = [...drive.files.values()].find(({ name }) => name === SONGS_FILE_NAME);
            return file ? JSON.parse(file.contents) : null;
        },
        // The names of all files except songs.json
        attachmentNames() {
            return [...drive.files.values()].map(({ name }) => name).filter(name => name !== SONGS_FILE_NAME).sort();
        }
    };

    const server = http.createServer(async (request, response) => {
        // like the real Drive, allow requests from other sites, and let them read the Location header
        response.setHeader("Access-Control-Allow-Origin", "*");
        response.setHeader("Access-Control-Allow-Headers", "authorization,content-type");
        response.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE");
        response.setHeader("Access-Control-Expose-Headers", "Location");
        if (request.method === "OPTIONS") {
            response.end();
            return;
        }

        const chunks = [];
        for await (const chunk of request) {
            chunks.push(chunk);
        }
        const isTransfer = request.url.startsWith("/upload-contents") || request.url.includes("alt=media");
        if (drive.isSlow || (drive.isTransferSlow && isTransfer)) {
            await new Promise(resolve => setTimeout(resolve, PAUSE_MS));
        }
        const { status = 200, body = "" } = handleRequest(request, response, Buffer.concat(chunks));
        response.statusCode = status;
        response.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    drive.url = `http://localhost:${server.address().port}`;
    drive.stop = () => {
        server.closeAllConnections();
        server.close();
    };

    function handleRequest(request, response, body) {
        const url = new URL(request.url, drive.url);
        const uploadType = url.searchParams.get("uploadType");
        const fileId = url.pathname.split("/files/")[1];
        const file = drive.files.get(fileId);

        if (drive.isBroken) {
            return { status: 500 };
        }
        if (url.pathname === "/upload-contents") {
            // second half of a resumable upload. Like the real Drive, this needs no access token.
            const { fileId: existingId, name, parents } = uploads.get(url.searchParams.get("id"));
            const type = request.headers["content-type"];
            if (existingId) {
                if (!drive.files.has(existingId)) {
                    return { status: 404 };
                }
                Object.assign(drive.files.get(existingId), { contents: body, type });
                drive.requests.push(`update ${name}`);
                return { body: { id: existingId } };
            }
            const id = drive.addFile(name, body);
            Object.assign(drive.files.get(id), { parents, type });
            drive.requests.push(`upload ${name}`);
            return { body: { id } };
        }
        if (!request.headers.authorization?.startsWith("Bearer test-token")) { // the fake Google adds a number
            return { status: 401 };
        }
        if (fileId && !file) {
            return { status: 404 };
        }
        if (uploadType === "resumable") {
            if (drive.isFull && !fileId) {
                return { status: 403, body: { error: { errors: [{ reason: "storageQuotaExceeded" }] } } };
            }
            const id = String(nextId++);
            uploads.set(id, fileId ? { fileId, name: file.name } : JSON.parse(body));
            response.setHeader("Location", `${drive.url}/upload-contents?id=${id}`);
            return {};
        }
        if (!fileId) {
            // the list of files, in pages, where the page token is simply the position to continue from
            const searchedName = url.searchParams.get("q")?.match(/name='(.*?)'/)[1]; // the page only ever searches by name
            const start = Number(url.searchParams.get("pageToken") ?? 0);
            const end = start + drive.pageSize;
            const files = [...drive.files].map(([id, { name, createdTime }]) => ({ id, name, createdTime }))
                .filter(({ name }) => !searchedName || name === searchedName);
            drive.requests.push("list");
            return { body: { files: files.slice(start, end), nextPageToken: end < files.length ? String(end) : undefined } };
        }
        if (request.method === "DELETE") {
            drive.files.delete(fileId);
            drive.requests.push(`delete ${file.name}`);
            return { status: 204 };
        }
        drive.requests.push(`download ${file.name}`);
        return { body: file.contents };
    }

    return drive;
}
