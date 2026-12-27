// Connects an app to the user's Google Drive, without a server. It's used by several apps, and must stay the same in all of
// them: see "google-drive.js" in CLAUDE.md. So nothing in here may depend on one app.
//
// Google gives us an access token, which works for about an hour. A new one needs a popup, which closes by itself if the user
// has given access before. Browsers only allow popups shortly after a click.

const GOOGLE_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
// only gives access to the app's own hidden folder, and not to any of the user's files
const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const TOKEN_MARGIN = 60 * 1000; // in milliseconds. A token that ends sooner than this counts as expired already.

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

    // when the user connects or disconnects in another browser tab
    window.addEventListener('storage', event => {
        if (event.key === tokenKey || event.key === tokenExpiresAtKey) {
            onChange();
        }
    });

    return { getState, getToken, getScriptState, loadScript, connect, disconnect };
}
