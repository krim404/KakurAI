// The guest commands the Hermes apps (hermes-web.ts, hermes-desktop.ts) share: one gateway with the
// Webapp listener, which serves both the Webapp and the desktop app. The image presets
// ~/.hermes/config.yaml with the settings these commands check for (Dockerfile). The image's boot
// gate runs them too (guest/boot-gate.mjs).

/** The gateway's Webapp listener (config webapp.port). */
export const WEBAPP_PORT = 9120;
/** `hermes gateway ensure` waits this long for the gateway, which takes minutes to start in the guest. */
const GATEWAY_START_S = 1800;
/** The niceness of a gateway the page starts after boot, below the user's own programs. */
const PREWARM_NICE = 10;
/** The guest memory (MemTotal, KiB) below which the page starts no gateway after boot; it takes about 400 MiB. */
const PREWARM_MIN_MEM_KIB = 1536 * 1024;
/** How long socat waits for the control socket's answer after sending the request, in s (the gateway closes the connection after it). */
const LINK_ANSWER_S = 30;

/** Hermes' config stage once: the apps offer a fresh install without ~/.hermes/config.yaml. */
export const HERMES_CONFIG =
	'[ -f "$HOME/.hermes/config.yaml" ] || HERMES_HOME="$HOME/.hermes" bash /opt/hermes/hermes-agent/scripts/install.sh --dir /opt/hermes/hermes-agent --non-interactive --stage config';

/** The Webapp listener turned on once. */
export const HERMES_WEBAPP_ON = `{ grep -A3 '^webapp:' "$HOME/.hermes/config.yaml" | grep -q 'enabled: true' || { hermes config set webapp.enabled true && hermes config set webapp.port ${WEBAPP_PORT}; }; }`;

const WEBAPP_SERVING = `curl -fs -o /dev/null http://127.0.0.1:${WEBAPP_PORT}/`;
const GATEWAY_ENSURE = `hermes gateway ensure --timeout ${GATEWAY_START_S} --json >/dev/null`;

/** The gateway up, restarted when it runs without the Webapp listener; no Python when it serves already. */
export const HERMES_GATEWAY = `{ ${WEBAPP_SERVING} || { ${GATEWAY_ENSURE} && { ${WEBAPP_SERVING} || hermes gateway restart; }; }; }`;

/**
 * A one-use Webapp launch link: from the gateway's control socket, else as `hermes webapp --no-open`
 * prints it (a gateway whose control socket answers otherwise).
 */
export const HERMES_LAUNCH_LINK = `{ printf '%s\\n' '{"protocol":1,"id":1,"verb":"webapp-launch","params":{}}' | socat -t ${LINK_ANSWER_S} - UNIX-CONNECT:"$HOME/.hermes/gateway.sock" | grep -F '/webapp/launch#' || hermes webapp --no-open --skip-build; }`;

/**
 * The gateway started at a lower priority when Hermes has served the Webapp before (its session
 * token exists) and the guest has the memory for it, so its apps find it running: the page runs it
 * after boot (boot.ts).
 */
export const HERMES_PREWARM = `[ ! -f "$HOME/.hermes/webapp/session-token" ] || [ "$(awk '/^MemTotal:/ { print $2 }' /proc/meminfo)" -lt ${PREWARM_MIN_MEM_KIB} ] || ${WEBAPP_SERVING} || nice -n ${PREWARM_NICE} ${GATEWAY_ENSURE}`;
