// End of the Authentik popup (auth.js): hands code, state or error to the page and closes.
const params = new URLSearchParams(location.search);
const channel = new BroadcastChannel("kakurai-auth");
channel.postMessage({ state: params.get("state"), code: params.get("code"), error: params.get("error") });
channel.close();
history.replaceState(null, "", location.pathname);
window.close();
