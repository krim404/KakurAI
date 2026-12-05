<p align="center"><img src="desktop/assets/logo.svg" width="128" height="128" alt="KakurAI logo"></p>

# KakurAI

The name comes from the Japanese *kakuri* (隔離): isolation, quarantine. Add the AI that is kept in
there, and kakuri becomes KakurAI.

An isolated sandbox for AI coding agents that runs on the user's own computer, inside a browser tab.

KakurAI boots a complete arm64 Debian desktop with Claude Code, Codex, pi, opencode, Hermes, a browser
and editors on [unkernel](https://github.com/pithings/unkernel), a Linux kernel compiled to
WebAssembly. The agents work in a real Linux system. That system lives entirely inside the browser's
sandbox, so a misbehaving agent cannot reach the host.

> **Status: proof of concept.** KakurAI shows that the approach works; it is not a hardened or
> maintained product. Read [Security](#security) before trusting it with anything valuable.
>
> **Built with Claude.** The code, the guest image and this documentation were written largely by
> Anthropic's Claude (through Claude Code), directed and tested by a human.

## Motivation

Coding agents run shell commands, install packages, open browsers and edit files on their own. On a
normal workstation they do this with the user's full rights: they can read SSH keys and browser
profiles, reach every service on the LAN, and change or delete any file. A prompt injection in a
web page, an issue or a dependency is enough to turn a helpful agent into a hostile one.

The usual answers are remote desktops in a cluster or local containers and VMs. Remote desktops
need servers, GPUs and a network path for every keystroke. Local containers share the host kernel
and usually see far more of the host than needed. VMs need a hypervisor, admin rights and a
per-platform setup.

KakurAI takes a different route: the browser is already the most battle-tested sandbox on every
desktop. If the whole agent machine runs as WebAssembly in a tab, isolation comes from the browser,
and the only setup is opening a page.

## Goal

- **Isolation first.** The host computer, its files, its credentials and its network must stay out of
  reach of the agents in the guest, unless the user hands over a specific piece explicitly.
- **A useful workplace.** Terminal agents, a browser the agents can drive, editors (Zed, VS Code),
  desktop apps (Claude Desktop, Hermes Desktop), a file manager and a KDE-style desktop.
- **Your project, nothing else.** The user picks project folders; only those appear in the guest
  under `~/work`.
- **Visible network use.** Every outgoing connection of the guest is shown and can be allowed or
  denied, per connection or permanently.
- **Three ways to run** the same image:
  1. local: the page and the VM in the user's browser, a relay on the user's computer;
  2. remote page: the page from a server, the VM still in the user's browser;
  3. remote pod: the VM on a server, the page shows its desktop.

## Security

Security is the main goal; performance and convenience come second. The design draws hard lines
and lets the user move them one step at a time.

| Asset | Control | Residual risk |
|---|---|---|
| Host OS and processes | The guest is WebAssembly in the browser sandbox. No host commands are registered with the VM. | A bug in the browser, V8 or unkernel |
| Host files | Nothing is shared by default. Only folders the user picks through the File System Access API are mounted, each under `~/work/<name>`. | Agents can change or delete everything inside a shared folder. Share git-tracked folders. |
| Network | The guest has no sockets of its own. All TCP goes through a Wisp relay, which needs a valid access token of the login (no login, no network). The page's firewall asks per destination (once, deny, always, allow all) and keeps the rules in the browser. The relay refuses loopback and can limit ports; a deployment adds network policies. | Data can leave through any destination the user allows and the relay reaches. |
| Page and its storage | The page is cross-origin isolated (COOP/COEP). Guest web UIs are served from separate per-port origins, so guest pages cannot script the page. | Regressions in upstream or in the embedding |
| Login | OpenID Connect authorization code flow with PKCE in a popup. Tokens stay in the page's memory. | A compromised page origin |
| LLM key | Handed to the guest on purpose after login, so the agents can call the LLM. | Readable by every process in the guest. Use per-user keys with a budget. |
| Downloads | Files leave the guest only through an explicit download to the host. | The user decides what to open |
| Supply chain | unkernel is pinned to one release. The guest image is built from pinned packages. | Young upstream with one main author |

Known gaps: there is no written threat model, and the embedding has not had an independent security
review.

## Repository layout

| Path | Content |
|---|---|
| `desktop/` | The page: a fork of the unkernel web UI (`desktop/web`) and SDK (`desktop/js`). KakurAI's own modules are in `desktop/web/src/kakurai/` (login, firewall, folders, downloads, connections). |
| `page/` | The Wisp relay (`serve.mjs`, its token check `oidc-token.mjs`) and the guest web bridge (`preview/`). |
| `guest/` | Files of the guest image. |
| `Dockerfile` | The guest image (target `erofs`: the Debian arm64 system as an erofs image) and the server image (page and relay). |
| `.gitlab-ci.yml` | Builds both: the guest image as a public job artifact, the server image into the registry. |
| `app/` | The desktop programs: launcher, default settings, packaging (`build.sh`, `installer.nsi`). |
| `compose.yaml`, `deploy/` | The server with Docker Compose and Caddy. |

## Desktop programs

For mode 1 without a development setup: a Windows installer, a macOS app and a Linux AppImage
(GitHub releases, built by `.github/workflows/desktop.yml` with `app/build.sh`). Each holds a Node
runtime, the page and the relay, starts both on this computer behind `http://127.0.0.1:8080` and
opens the browser. The guest image is downloaded once per version from the CI artifact into the
user's cache directory. Settings: `kakurai.env` next to the program or in the profile directory
(`%APPDATA%\KakurAI`, `~/Library/Application Support/KakurAI`, `~/.config/kakurai`), the keys of the
shipped `kakurai.default.env`, which a first start copies into the profile.

## Running locally

Requirements: Node 24 or newer, `make`, a Chromium-based browser. pnpm is used when installed,
otherwise `npx` fetches the version from `desktop/package.json`.

1. Put a guest image at `build/kakurai.erofs` (the CI's newest is the `guest-image` job artifact),
   or build one with Docker Buildx (arm64 natively or emulated):

   ```sh
   make image [BUILDER=<builder>]
   make install-image
   ```

2. Start relay and page together (installs the dependencies on the first run):

   ```sh
   make start
   ```

   With a login (see [Configuration](#configuration)):

   ```sh
   KAKURAI_OIDC_ISSUER=https://auth.example.org/application/o/kakurai/ \
   KAKURAI_OIDC_CLIENT_ID=kakurai make start
   ```

3. Open <http://127.0.0.1:8080>.

`make check` runs the same checks as the CI.

## Configuration

Everything is set by environment variables at run time, for `make start` as for the server image.

Page (`desktop/web`, answered to the browser as `/kakurai.json`):

| Variable | Meaning |
|---|---|
| `KAKURAI_OIDC_ISSUER` | OpenID Connect issuer URL. The page reads `<issuer>/.well-known/openid-configuration`. Without it the login is off. |
| `KAKURAI_OIDC_CLIENT_ID` | Client id of a public client with PKCE. Its redirect URI is `<page origin>/auth-callback.html`. |
| `KAKURAI_OIDC_SCOPE` | Requested scopes, default `openid profile offline_access litellm_api_key` (`offline_access`: the refresh token that renews the access token). The userinfo claim `litellm_api_key` carries the user's LLM key. |
| `KAKURAI_GUEST_ARTIFACT` | Server image only: the URL of a GitLab job artifact archive that holds the guest image uncompressed, e.g. `https://git.example.org/api/v4/projects/<id>/jobs/artifacts/main/download?job=guest-image`. The server answers `/distros/kakurai.erofs` from it, always the newest. |
| `KAKURAI_GUEST_FILE` | The image's name in that archive, default `kakurai.erofs`. |
| `KAKURAI_GUEST_CACHE` | A directory: the server downloads each new image there and serves the local copy (and the last one without network). `/healthz/guest` answers 200 once the newest image is complete there (the first call starts the download): a readiness probe for it lets a new server download before it takes requests. |
| `PORT`, `HOST` | Where the built page server listens (default 3000, all interfaces). |
| `KAKURAI_RELAY` | Dev server only: where it proxies `/wisp/`, default `http://127.0.0.1:8077`. |

Relay (`page/serve.mjs`):

| Variable | Meaning |
|---|---|
| `KAKURAI_OIDC_ISSUER`, `KAKURAI_OIDC_CLIENT_ID` | With both set, an upgrade needs the login's access token (checked against the issuer's keys). Without them the relay starts only on a loopback address. |
| `KAKURAI_RELAY_OPEN` | `1`: start without a login on any address (an open proxy for whoever reaches it). |
| `KAKURAI_HOST`, `KAKURAI_PORT` | Listen address, default `127.0.0.1:8077`. |
| `KAKURAI_ORIGIN` | The origin whose Host header the relay accepts, e.g. `https://kakurai.example.org`. |
| `KAKURAI_RELAY_PORTS` | Comma-separated target ports; default all. |
| `KAKURAI_PAGE_ORIGIN`, `KAKURAI_PREVIEW_ORIGIN` | The page's origin, the only one that may frame guest web UIs, and the per-port origin template (`{port}` for the guest port). |

The identity provider must allow the page's origin for CORS on its discovery, token and userinfo
endpoints. Authentik does this for the origins of the provider's redirect URIs.

## Server image

The final stage of the `Dockerfile` holds the page and the relay; one image runs as two containers
behind a reverse proxy that sends `/wisp/` (WebSocket) to the relay and everything else to the page.
`compose.yaml` runs exactly that with Caddy (`deploy/Caddyfile`), configured by a `.env` file next to
it, which stays out of git and out of the image:

```sh
cp .env.example .env    # then set the origin, the OIDC client and the artifact URL
docker compose up -d
```

## License

KakurAI is released under the [Apache License 2.0](LICENSE).

`desktop/` is derived from unkernel's SDK and web page, which are MIT-licensed by Pooya Parsa
([desktop/LICENSE-MIT](desktop/LICENSE-MIT)); some files under `desktop/web/src/themes/kde/` carry
their own notices ([NOTICE.md](desktop/web/src/themes/kde/NOTICE.md)). The unkernel npm package
(kernel and base system, GPL-2.0) and the packages in the guest image keep their own licenses.
