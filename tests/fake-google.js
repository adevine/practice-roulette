// A small stand-in for Google's script for connecting to Google Drive (https://accounts.google.com/gsi/client), so that the
// tests never use a real account. Loaded in the page, see setUpFakeGoogle() in helpers.mjs.

// Tests can change this, e.g. with page.run(() => fakeGoogle.answer = 'close')
window.fakeGoogle = {
    // what the user does in the popup: 'allow', 'deny', 'close', or 'wait' to leave it open until answerPopup() is called
    answer: 'allow',
    expiresIn: 3599, // how long a token works, in seconds
    configs: [], // what the app gave to initTokenClient()
    popups: [], // the options for each popup that was opened
    revokedTokens: [],
    answerPopup: null
};

window.google = {
    accounts: {
        oauth2: {
            initTokenClient(config) {
                const { client_id, scope, callback, error_callback } = config;
                fakeGoogle.configs.push({ client_id, scope });
                const answerPopup = answer => {
                    if (answer === 'close') {
                        error_callback({ type: 'popup_closed' });
                    } else if (answer === 'deny') {
                        callback({ error: 'access_denied' });
                    } else if (answer === 'error') {
                        callback({ error: 'server_error' });
                    } else if (answer === 'allowWithoutScope') {
                        callback({ access_token: 'useless-token', expires_in: fakeGoogle.expiresIn, scope: '' });
                    } else {
                        const token = `test-token-${fakeGoogle.popups.length}`;
                        callback({ access_token: token, expires_in: fakeGoogle.expiresIn, scope });
                    }
                };
                return {
                    requestAccessToken(options) {
                        // like a real browser, only allow a popup shortly after a click
                        if (!navigator.userActivation.isActive) {
                            setTimeout(() => error_callback({ type: 'popup_failed_to_open' }));
                            return;
                        }
                        fakeGoogle.popups.push(options);
                        fakeGoogle.answerPopup = answerPopup;
                        if (fakeGoogle.answer !== 'wait') {
                            setTimeout(() => answerPopup(fakeGoogle.answer));
                        }
                    }
                };
            },
            hasGrantedAllScopes: (response, ...scopes) => scopes.every(scope => response.scope.split(' ').includes(scope)),
            revoke(token, done) {
                fakeGoogle.revokedTokens.push(token);
                setTimeout(done);
            }
        }
    }
};
