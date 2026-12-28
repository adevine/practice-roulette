// Connects an app to the user's Google Drive, without a server. It's used by several apps, and must stay the same in all of
// them: see "google-drive.js" in CLAUDE.md. So nothing in here may depend on one app.
//
// Google gives us an access token, which works for about an hour. A new one needs a popup, which closes by itself if the user
// has given access before. Browsers only allow popups shortly after a click.

const GOOGLE_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
// only gives access to the app's own hidden folder, and not to any of the user's files
const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const TOKEN_MARGIN = 60 * 1000; // in milliseconds. A token that ends sooner than this counts as expired already.
const GOOGLE_DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const GOOGLE_DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';
const REQUEST_TIMEOUT = 2 * 60 * 1000; // in milliseconds, so that an app doesn't wait forever for a request that got stuck

// Returns the name to use for a file in Google Drive. While testing on this computer it's another one, e.g. "test-songs.json", as
// the live website uses the same hidden folder, and a test must never change real data. Use this for every file, without exception.
function getDriveFileName(baseName, hostName = location.hostname) {
    const isTest = ['localhost', '127.0.0.1', '[::1]'].includes(hostName);
    return isTest ? `test-${baseName}` : baseName;
}

// Returns an object for connecting to Google Drive. It needs:
// - clientId: the app's client id from the Google Cloud console
// - tokenKey and tokenExpiresAtKey: the names for saving the access token in localStorage, and when it expires. Some people
//   advise against saving it there, but that is generally bad advice, see
//   https://pragmaticwebsecurity.com/articles/oauthoidc/localstorage-xss.html, and the token gives very little access
// - onChange: called whenever getState() or getScriptState() may return something else
// - onConnected: called each time Google gives a new token, so when the user connects or reconnects. That's the time to sync.
function createGoogleDrive({ clientId, tokenKey, tokenExpiresAtKey, onChange, onConnected = () => {} }) {
    let scriptState = 'notLoaded';
    let tokenClient = null; // Google's object for asking for a token
    let resolveConnecting = null; // while waiting for the popup: tells connect() how it ended

    // 'disconnected', 'connecting' while the popup is open, 'connected', or 'expired' if the user has to connect again
    function getState() {
        if (resolveConnecting) {
            return 'connecting';
        }
        if (getToken() === null) {
            return 'disconnected';
        }
        const expiresAt = Date.parse(localStorage.getItem(tokenExpiresAtKey));
        return expiresAt > Date.now() + TOKEN_MARGIN ? 'connected' : 'expired';
    }

    // The access token, for the header "Authorization: Bearer ..." of requests to Google Drive, or null if not connected. It only
    // works while the state is 'connected'.
    function getToken() {
        return localStorage.getItem(tokenKey);
    }

    // The state of Google's script, which connect() and disconnect() need: 'notLoaded', 'loading', 'loaded' or 'failed'
    function getScriptState() {
        return scriptState;
    }

    // Loads Google's script, unless that was done already. If it fails, it's tried again when the device is back online, or when
    // this is called again.
    function loadScript() {
        if (scriptState === 'loading' || scriptState === 'loaded') {
            return;
        }
        scriptState = 'loading';
        const script = document.createElement('script');
        script.src = GOOGLE_SCRIPT_URL;
        script.onload = () => {
            tokenClient = google.accounts.oauth2.initTokenClient({
                client_id: clientId,
                scope: GOOGLE_DRIVE_SCOPE,
                callback: handleToken,
                error_callback: handlePopupError
            });
            scriptState = 'loaded';
            onChange();
        };
        script.onerror = () => {
            script.remove();
            scriptState = 'failed';
            window.addEventListener('online', loadScript, { once: true });
            onChange();
        };
        document.head.append(script);
        onChange();
    }

    // Asks Google for access, or for a new token if it has expired. Call this right after a click, as it opens a popup. Returns
    // how it ended: 'connected', 'cancelled' by the user, 'blocked' if the browser didn't allow the popup, or 'failed'.
    async function connect() {
        if (!tokenClient || resolveConnecting) {
            return 'failed';
        }
        return new Promise(resolve => {
            resolveConnecting = resolve;
            onChange();
            // the empty prompt means that Google only asks the user something if that is needed
            tokenClient.requestAccessToken({ prompt: '' });
        });
    }

    function finishConnecting(result) {
        const resolve = resolveConnecting;
        resolveConnecting = null;
        onChange();
        resolve?.(result);
    }

    // called by Google with a token, or with an error
    function handleToken(response) {
        if (response.error || !google.accounts.oauth2.hasGrantedAllScopes(response, GOOGLE_DRIVE_SCOPE)) {
            console.warn('No access to Google Drive:', response.error);
            const isDenied = response.error === 'access_denied';
            if (isDenied) {
                forgetToken(); // the user doesn't want to be connected any more, if they were before
            }
            finishConnecting(isDenied ? 'cancelled' : 'failed');
            return;
        }
        try {
            localStorage.setItem(tokenExpiresAtKey, new Date(Date.now() + response.expires_in * 1000).toISOString());
            localStorage.setItem(tokenKey, response.access_token);
        } catch (e) {
            console.warn('Could not save the access token:', e); // the storage is full
            finishConnecting('failed');
            return;
        }
        finishConnecting('connected');
        onConnected();
    }

    // called by Google if the popup didn't open, or was closed too early
    function handlePopupError({ type }) {
        console.warn('Problem with the popup from Google:', type);
        const results = { popup_closed: 'cancelled', popup_failed_to_open: 'blocked' };
        finishConnecting(results[type] ?? 'failed');
    }

    // Forgets the token, and tells Google that the app no longer has access. What is in Google Drive stays there.
    function disconnect() {
        const token = getToken();
        if (token !== null) {
            google.accounts.oauth2.revoke(token, () => {}); // doesn't do anything if the token has expired
        }
        forgetToken();
        onChange();
    }

    function forgetToken() {
        localStorage.removeItem(tokenKey);
        localStorage.removeItem(tokenExpiresAtKey);
    }

    // Sends a request to Google Drive with the access token, and returns the response. Throws an error if it failed, with its
    // status, and with isDriveFull if there is no space left. If Google doesn't accept the token any more, it counts as expired.
    async function request(url, options = {}) {
        const token = getToken();
        const response = await fetch(url, {
            signal: AbortSignal.timeout?.(REQUEST_TIMEOUT), // older browsers don't have this
            ...options,
            headers: { ...options.headers, Authorization: `Bearer ${token}` }
        });
        if (response.status === 401 && token !== null && token === getToken()) {
            localStorage.removeItem(tokenExpiresAtKey);
            onChange();
        }
        return checkResponse(response);
    }

    async function checkResponse(response) {
        if (!response.ok) {
            const error = new Error(`Google Drive request failed: ${response.status}`);
            error.status = response.status;
            error.isDriveFull = response.status === 403 && (await response.text()).includes('storageQuotaExceeded');
            throw error;
        }
        return response;
    }

    // Finds the files with the given name in the app's hidden folder, each { id, md5Checksum, createdTime }, the oldest first.
    // There can be more than one, as Drive allows files with the same name, e.g. if two devices saved it at the same time.
    async function findFiles(name) {
        const query = encodeURIComponent(`name='${name}' and trashed=false`);
        const response = await request(`${GOOGLE_DRIVE_FILES_URL}?spaces=appDataFolder&q=${query}&fields=files(id,md5Checksum,createdTime)`);
        const { files } = await response.json();
        return files.sort((a, b) => Date.parse(a.createdTime) - Date.parse(b.createdTime) || (a.id < b.id ? -1 : 1));
    }

    // Returns the response for the contents of a file, e.g. for its text(). The options are those of fetch(). For large files, use
    // { signal: null } to have no time limit.
    function readFile(id, options = {}) {
        return request(`${GOOGLE_DRIVE_FILES_URL}/${id}?alt=media`, options);
    }

    // Saves a file in the app's hidden folder. With an id, this replaces the contents of that file, and otherwise it makes a new one.
    // The contents are a Blob. The options are for sending them, see readFile(). Returns its { id, md5Checksum }.
    async function saveFile(name, contents, id = null, options = {}) {
        // A "resumable" upload is the only kind that allows more than 5 MB. The first request returns the address for the contents. If
        // the second one is interrupted, the old contents stay.
        const startResponse = await request(`${GOOGLE_DRIVE_UPLOAD_URL}${id ? `/${id}` : ''}?uploadType=resumable&fields=id,md5Checksum`, {
            method: id ? 'PATCH' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(id ? {} : { name, parents: ['appDataFolder'] })
        });
        const uploadResponse = await checkResponse(await fetch(startResponse.headers.get('Location'), {
            signal: AbortSignal.timeout?.(REQUEST_TIMEOUT),
            ...options,
            method: 'PUT',
            body: contents
        }));
        return uploadResponse.json();
    }

    // deletes a file for good, as files in the hidden folder can't be moved to the trash
    async function deleteFile(id) {
        await request(`${GOOGLE_DRIVE_FILES_URL}/${id}`, { method: 'DELETE' });
    }

    // when the user connects or disconnects in another browser tab
    window.addEventListener('storage', event => {
        if (event.key === tokenKey || event.key === tokenExpiresAtKey) {
            onChange();
        }
    });

    return { getState, getToken, getScriptState, loadScript, connect, disconnect, request, findFiles, readFile, saveFile, deleteFile };
}
