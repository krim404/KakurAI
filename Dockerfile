# syntax=docker/dockerfile:1
# check=skip=FromPlatformFlagConstDisallowed
# KakurAI: the guest image and the server that delivers it.
#
# Stages up to `erofs` build the guest (linux/arm64 whatever the target platform, the guest
# userland is aarch64): unkernel's Debian distro image with the agent stack, the headed browser for
# MCP and Claude Desktop installed, written out as an erofs root (kakurai.erofs) that the page
# streams with HTTP range requests; CI publishes it as a job artifact. The final stage `server`
# holds the page (the Nitro build of desktop/web with unkernel's kernel) and the Wisp relay
# (page/serve.mjs): one image, started as two containers, configured by environment variables.
#
# The agent stack files are in guest/pistack/ (guest/pistack/README.md).
#
#   docker buildx build --target erofs --output type=local,dest=build/next .   the guest image
#   docker buildx build .                                                     the server

ARG DEBIAN_IMAGE=debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0
ARG NODE_IMAGE=node:26-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389

FROM --platform=linux/arm64 ${DEBIAN_IMAGE} AS tools
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl erofs-utils \
    && rm -rf /var/lib/apt/lists/*

FROM tools AS stock
# The pinned upstream Debian image, unpacked with owners and modes.
# renovate: datasource=github-releases depName=pithings/unkernel
ARG UNKERNEL_RELEASE=v0.3.0-261202-b033dc7
ARG DEBIAN_EROFS_SHA256=3287d779063081d036e1e616ef0b41c601736ad46ad778ad048644a26eaa7450
RUN set -eux; \
    curl -fsSLo /tmp/debian.erofs \
      "https://github.com/pithings/unkernel/releases/download/${UNKERNEL_RELEASE}/debian.erofs"; \
    echo "${DEBIAN_EROFS_SHA256}  /tmp/debian.erofs" | sha256sum -c -; \
    fsck.erofs --extract=/rootfs --preserve /tmp/debian.erofs; \
    rm /tmp/debian.erofs; \
    test "$(stat -c %u:%g /rootfs/home/user)" = 1000:1000; \
    test "$(cat /rootfs/usr/lib/kw-distro)" = debian

FROM --platform=linux/arm64 scratch AS rootfs
COPY --from=stock /rootfs/ /
SHELL ["/bin/bash", "-euo", "pipefail", "-c"]
ENV DEBIAN_FRONTEND=noninteractive
RUN test "$(stat -c %u:%g /home/user)" = 1000:1000

# Nothing starts services during the build; the image has no policy-rc.d at runtime.
RUN printf '#!/bin/sh\nexit 101\n' > /usr/sbin/policy-rc.d && chmod 0755 /usr/sbin/policy-rc.d

# An agent must not install packages by typing a command name.
RUN rm /etc/profile.d/kw-apt.sh /usr/local/sbin/kw-apt-install /usr/lib/kw-commands

# Tools, with the command line set of ansible-clients' linux base layer that agents use, Thunar as
# the file manager (librsvg2-common: Adwaita's SVG icons)
# (build-essential: the Hermes desktop app compiles node-pty for arm64; wl-clipboard: pi's
# copy on the page's Wayland desktop, whose clipboard wland bridges to the page's), the headed browser for Playwright MCP on Xorg over the kwfb framebuffer (/dev/fb0) and
# the kwinput evdev devices, and the fonts it renders with.
RUN apt-get update && apt-get install -y --no-install-recommends \
      git openssh-client ripgrep jq python3 python3-venv gnupg build-essential zsh wl-clipboard \
      iputils-ping net-tools dnsutils iproute2 curl wget rsync lsof htop btop ncdu nmap telnet \
      tmux screen zstd unzip file tree less vim nano procps sysstat yq pipx pkgconf bash-completion \
      thunar dbus-daemon librsvg2-common \
      chromium fonts-dejavu-core fonts-liberation \
      xserver-xorg-core xserver-xorg-video-fbdev xserver-xorg-input-evdev x11-apps x11-xserver-utils
COPY guest/xorg.conf /etc/X11/xorg.conf
# Thunar's right-click action "Auf diesen Computer herunterladen" (the page's download command).
COPY guest/thunar-uca.xml /etc/xdg/Thunar/uca.xml

# renovate: datasource=node-version depName=node
ARG NODE_MAJOR=26
RUN curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && node --version && npm --version

# npm runs install scripts only for packages named here; both fetch their native binary.
RUN mkdir -p /usr/etc && printf 'allow-scripts[]=%s\n' @anthropic-ai/claude-code opencode-ai > /usr/etc/npmrc

# renovate: datasource=npm depName=@anthropic-ai/claude-code
ARG CLAUDE_CODE_VERSION=2.1.337
# renovate: datasource=npm depName=@openai/codex
ARG CODEX_VERSION=0.174.0
# renovate: datasource=npm depName=@playwright/mcp
ARG PLAYWRIGHT_MCP_VERSION=0.0.86
# renovate: datasource=npm depName=opencode-ai
ARG OPENCODE_VERSION=1.19.6
RUN npm install -g --no-fund --no-audit \
      "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
      "@openai/codex@${CODEX_VERSION}" \
      "@playwright/mcp@${PLAYWRIGHT_MCP_VERSION}" \
      "opencode-ai@${OPENCODE_VERSION}" \
    && claude --version && codex --version && playwright-mcp --version && opencode --version

# The pi.dev stack by the template's installer (guest/pistack/install-pi-stack.sh).
# renovate: datasource=npm depName=@earendil-works/pi-coding-agent
ARG PI_VERSION=1.8.0
# renovate: datasource=github-releases depName=rtk-ai/rtk extractVersion=^v(?<version>.*)$
ARG RTK_VERSION=1.2.1
# renovate: datasource=github-releases depName=oven-sh/bun extractVersion=^bun-v(?<version>.*)$
ARG BUN_VERSION=1.4.5
# renovate: datasource=github-releases depName=astral-sh/uv
ARG UV_VERSION=0.13.10
# renovate: datasource=github-tags depName=github/spec-kit
ARG SPEC_KIT_VERSION=v1.4.5
RUN --mount=type=bind,source=guest/pistack/install-pi-stack.sh,target=/tmp/install-pi-stack.sh \
    PI_VERSION="${PI_VERSION}" RTK_VERSION="${RTK_VERSION}" BUN_VERSION="${BUN_VERSION}" \
    UV_VERSION="${UV_VERSION}" SPEC_KIT_VERSION="${SPEC_KIT_VERSION}" \
    bash /tmp/install-pi-stack.sh \
    && ln -sf /opt/bun/bin/pi /usr/local/bin/pi

# Hermes Agent by its own installer stages, as in the template, and its desktop app below.
# The read-only image is its runtime: updateMechanism "external" keeps Hermes from publishing
# launchers into it at each start, and its Python is compiled ahead (compileall: a few fixture
# files do not compile; main's bytecode is checked).
# renovate: datasource=github-releases depName=NousResearch/hermes-agent
ARG HERMES_VERSION=0.23.6
RUN export HERMES_HOME=/opt/hermes HOME=/tmp/hermes-build; \
    git -c advice.detachedHead=false clone -q --depth 1 --branch "v${HERMES_VERSION}" \
      https://github.com/NousResearch/hermes-agent.git /opt/hermes/hermes-agent; \
    cd /opt/hermes/hermes-agent; \
    for stage in prerequisites venv python-deps; do \
      bash scripts/install.sh --non-interactive --stage "$stage"; \
    done; \
    python="$(find /opt/hermes/tools -maxdepth 1 -type d -name 'python-3.14.*' | sort | tail -1)/bin/python3.14"; \
    "$python" -I -B -X utf8 hermes_cli/source_completion.py --source /opt/hermes/hermes-agent; \
    "$python" -I -c 'import json, sys; p = sys.argv[1]; s = json.load(open(p)); s["updateMechanism"] = "external"; json.dump(s, open(p, "w"), indent=2)' install-stamp.json; \
    "$python" -I -m compileall -q -j 0 -x '/(node_modules|tests?)/' /opt/hermes/hermes-agent /opt/hermes/installs /opt/hermes/tools || true; \
    test -f hermes_cli/__pycache__/main.cpython-314.pyc; \
    ln -sf /opt/hermes/hermes-agent/.hermes/bin/hermes /usr/local/bin/hermes; \
    rm -rf /tmp/hermes-build /opt/hermes/cache; \
    find /opt/hermes \( ! -perm -o+r -o -type d ! -perm -o+x \) -exec chmod a+rX {} +; \
    find /opt/hermes/installs /opt/hermes/tools \( ! -uid 1000 -o ! -gid 1000 \) -exec chown -h 1000:1000 {} +; \
    mkdir -p /tmp/hermes-check/.hermes; \
    ln -s /opt/hermes/installs /opt/hermes/tools /tmp/hermes-check/.hermes/; \
    chown -R 1000:1000 /tmp/hermes-check; \
    setpriv --reuid 1000 --regid 1000 --clear-groups env -u HERMES_HOME HOME=/tmp/hermes-check hermes --version \
      | grep -q "^Hermes Agent v${HERMES_VERSION} "; \
    rm -rf /tmp/hermes-check
# `hermes desktop --build-only` packages the Electron app; its menu entry and icons go to
# /usr/share and start through the template's hermes-desktop launcher.
COPY guest/pistack/hermes-desktop /usr/local/bin/hermes-desktop
RUN export HERMES_HOME=/opt/hermes HOME=/tmp/hermes-build XDG_DATA_HOME=/opt/hermes-share; \
    hermes desktop --build-only; \
    rm -rf /tmp/hermes-build /opt/hermes/cache; \
    find /opt/hermes \( ! -perm -o+r -o -type d ! -perm -o+x \) -exec chmod a+rX {} +; \
    find /opt/hermes/installs /opt/hermes/tools \( ! -uid 1000 -o ! -gid 1000 \) -exec chown -h 1000:1000 {} +; \
    entry=/opt/hermes-share/applications/com.nousresearch.hermes.desktop; \
    test -x /opt/hermes/hermes-agent/apps/desktop/release/linux*-unpacked/Hermes; \
    sed -i 's|^Exec=.*|Exec=/usr/local/bin/hermes-desktop|' "$entry"; \
    grep -qx 'Exec=/usr/local/bin/hermes-desktop' "$entry"; \
    test -f /opt/hermes-share/icons/hicolor/256x256/apps/hermes.png; \
    cp -a /opt/hermes-share/. /usr/share/; \
    rm -rf /opt/hermes-share; \
    chmod 0755 /usr/local/bin/hermes-desktop
# The Webapp (apps/desktop/dist-webapp): the desktop app's renderer for a browser, served by the
# gateway on loopback with webapp.enabled and shown in a guest web window (desktop/web/src/apps/gui/
# hermes-web.ts). socat forwards the window's connections as the guest user, whose uid the gateway
# checks on a launch link.
# The checkout's bytecode: compiled after the desktop and Webapp builds, which remove it; the guest
# user cannot write /opt.
RUN export HERMES_HOME=/opt/hermes HOME=/tmp/hermes-build; \
    hermes webapp --build-only; \
    test -f /opt/hermes/hermes-agent/apps/desktop/dist-webapp/index.html; \
    python="$(find /opt/hermes/tools -maxdepth 1 -type d -name 'python-3.14.*' | sort | tail -1)/bin/python3.14"; \
    "$python" -I -m compileall -q -j 0 -x '/(node_modules|tests?)/' /opt/hermes/hermes-agent || true; \
    py=$(find /opt/hermes/hermes-agent/hermes_cli /opt/hermes/hermes-agent/gateway -name '*.py' | wc -l); \
    pyc=$(find /opt/hermes/hermes-agent/hermes_cli /opt/hermes/hermes-agent/gateway -name '*.pyc' | wc -l); \
    echo "hermes_cli and gateway: $py sources, $pyc compiled"; \
    test "$pyc" -ge $(( py * 9 / 10 )); \
    rm -rf /tmp/hermes-build /opt/hermes/cache; \
    find /opt/hermes \( ! -perm -o+r -o -type d ! -perm -o+x \) -exec chmod a+rX {} +; \
    find /opt/hermes/installs /opt/hermes/tools \( ! -uid 1000 -o ! -gid 1000 \) -exec chown -h 1000:1000 {} +; \
    apt-get update && apt-get install -y --no-install-recommends socat && rm -rf /var/lib/apt/lists/*

# Claude Desktop from Anthropic's apt repository.
ARG CLAUDE_DESKTOP_VERSION=18.19841.1
RUN curl -fsSLo /usr/share/keyrings/claude-desktop-archive-keyring.asc \
      https://downloads.claude.ai/claude-desktop/key.asc \
    && echo "deb [signed-by=/usr/share/keyrings/claude-desktop-archive-keyring.asc] https://downloads.claude.ai/claude-desktop/apt/stable stable main" \
      > /etc/apt/sources.list.d/claude-desktop.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends "claude-desktop=${CLAUDE_DESKTOP_VERSION}" \
    && command -v claude-desktop

# VS Code in the browser, shown as a page window, with the agents' extensions from Open VSX for the
# guest user.
# renovate: datasource=github-releases depName=coder/code-server extractVersion=^v(?<version>.*)$
ARG CODE_SERVER_VERSION=4.146.0
# renovate: datasource=open-vsx depName=anthropic.claude-code
ARG CLAUDE_CODE_EXTENSION_VERSION=2.1.337
# renovate: datasource=open-vsx depName=openai.chatgpt
ARG CODEX_EXTENSION_VERSION=26.51123.101703
# renovate: datasource=open-vsx depName=sst-dev.opencode
ARG OPENCODE_EXTENSION_VERSION=1.0.1
RUN curl -fsSLo /tmp/code-server.deb \
      "https://github.com/coder/code-server/releases/download/v${CODE_SERVER_VERSION}/code-server_${CODE_SERVER_VERSION}_arm64.deb" \
    && apt-get install -y --no-install-recommends /tmp/code-server.deb \
    && rm /tmp/code-server.deb \
    && code-server --version \
    && setpriv --reuid 1000 --regid 1000 --init-groups env HOME=/home/user code-server \
      --install-extension "anthropic.claude-code@${CLAUDE_CODE_EXTENSION_VERSION}" \
      --install-extension "openai.chatgpt@${CODEX_EXTENSION_VERSION}" \
      --install-extension "sst-dev.opencode@${OPENCODE_EXTENSION_VERSION}" \
    && installed="$(setpriv --reuid 1000 --regid 1000 --init-groups env HOME=/home/user code-server --list-extensions)" \
    && for extension in anthropic.claude-code openai.chatgpt sst-dev.opencode; do \
         grep -qx "$extension" <<<"$installed"; \
       done

# Hermes keeps its dependency environment and tool store per HERMES_HOME; the user's ~/.hermes
# links to the image's, as the template's render-desktop-config does at start.
# Its config stage and the settings the page's Hermes commands check for (desktop/web/src/apps/gui/
# hermes*.ts, kakurai/session.ts): the Webapp listener on 9120, the model on llm.zad-giessen.de (the
# key comes with the login), no remote model catalog or update check, the desktop app's flags. No
# credential is created here: the gateway writes ~/.hermes/webapp/session-token at its first start.
RUN install -d -o 1000 -g 1000 /home/user/.hermes \
    && for shared in installs tools hermes-agent; do \
         ln -s "/opt/hermes/${shared}" "/home/user/.hermes/${shared}"; \
       done \
    && chown -h 1000:1000 /home/user/.hermes/* \
    && setpriv --reuid 1000 --regid 1000 --init-groups env -u HERMES_HOME HOME=/home/user hermes --version \
      | grep -q "^Hermes Agent v${HERMES_VERSION} " \
    && setpriv --reuid 1000 --regid 1000 --init-groups env -u HERMES_HOME HOME=/home/user sh -ec ' \
         HERMES_HOME="$HOME/.hermes" bash /opt/hermes/hermes-agent/scripts/install.sh \
           --dir /opt/hermes/hermes-agent --non-interactive --stage config >/dev/null; \
         set_config() { hermes config set "$1" "$2" >/dev/null || echo "WARNING: hermes config set $1 failed" >&2; }; \
         set_config webapp.enabled true; \
         set_config webapp.port 9120; \
         set_config model.provider custom; \
         set_config model.base_url https://llm.zad-giessen.de/v1; \
         set_config model.default kubeai/qwen38-flash-next-guarded; \
         set_config model_catalog.enabled false; \
         set_config updates.check false; \
         set_config desktop.manage_launcher_entry false; \
         set_config desktop.electron_flags "[\"--ozone-platform=wayland\", \"--disable-component-update\", \"--force-prefers-reduced-motion\"]"' \
    && test ! -e /home/user/.hermes/webapp/session-token \
    && test ! -e /home/user/.hermes/auth.json

# Zed, a Wayland window on the page.
# renovate: datasource=github-releases depName=zed-industries/zed extractVersion=^v(?<version>.*)$
ARG ZED_VERSION=1.31.0
ARG ZED_SHA256=5b211035b3f3cfa699f863bde3af0f84be53ade1be983512a9bc19247035d89a
RUN curl -fsSLo /tmp/zed.tar.gz \
      "https://github.com/zed-industries/zed/releases/download/v${ZED_VERSION}/zed-linux-aarch64.tar.gz" \
    && echo "${ZED_SHA256}  /tmp/zed.tar.gz" | sha256sum -c - \
    && tar -xzf /tmp/zed.tar.gz -C /opt \
    && ln -s /opt/zed.app/bin/zed /usr/local/bin/zed \
    && rm /tmp/zed.tar.gz \
    && test -x /opt/zed.app/bin/zed

# Zed's settings: the template's (opencode as agent server, no telemetry), its own Open and Save As
# pickers (the system's need a desktop portal on a session bus the guest lacks), and quitting with
# its last window, so the next start opens a new instance.
COPY guest/pistack/config/zed-settings.json /tmp/zed-settings.json
RUN install -d -o 1000 -g 1000 /home/user/.config /home/user/.config/zed \
    && python3 -c 'import json, sys; s = json.load(open(sys.argv[1])); s.update({"use_system_path_prompts": False, "on_last_window_closed": "quit_app"}); json.dump(s, open(sys.argv[2], "w"), indent=2)' \
      /tmp/zed-settings.json /home/user/.config/zed/settings.json \
    && chown 1000:1000 /home/user/.config/zed/settings.json \
    && rm /tmp/zed-settings.json

# zsh with oh-my-zsh, powerlevel10k and its profile (guest/p10k.zsh) as the ansible role shell_zsh
# rolls them out, the login shell of the guest user.
# gitstatusd, which powerlevel10k otherwise downloads on the first prompt, is installed here.
# renovate: datasource=git-refs depName=https://github.com/ohmyzsh/ohmyzsh branch=master
ARG OMZ_COMMIT=2dee1cb94f5221de0bc13f4f3fa3680d58207f9e
# renovate: datasource=git-refs depName=https://github.com/romkatv/powerlevel10k branch=master
ARG P10K_COMMIT=d05a1b00f9a61f9578bf9dc19b8451942dde8734
COPY --chown=1000:1000 guest/p10k.zsh /home/user/.p10k.zsh
COPY --chown=1000:1000 guest/zshrc /home/user/.zshrc
RUN set -eux; \
    fetch() { \
      git init -q "$2" && git -C "$2" fetch -q --depth 1 "$1" "$3" && git -C "$2" checkout -q FETCH_HEAD; \
    }; \
    fetch https://github.com/ohmyzsh/ohmyzsh.git /home/user/.oh-my-zsh "${OMZ_COMMIT}"; \
    fetch https://github.com/romkatv/powerlevel10k.git \
      /home/user/.oh-my-zsh/custom/themes/powerlevel10k "${P10K_COMMIT}"; \
    install -d /home/user/.zshrc.d; \
    chown -R 1000:1000 /home/user/.oh-my-zsh /home/user/.zshrc.d; \
    setpriv --reuid 1000 --regid 1000 --init-groups env HOME=/home/user \
      /home/user/.oh-my-zsh/custom/themes/powerlevel10k/gitstatus/install; \
    usermod -s /usr/bin/zsh user; \
    test "$(getent passwd user | cut -d: -f7)" = /usr/bin/zsh; \
    test -f /home/user/.oh-my-zsh/oh-my-zsh.sh; \
    test -f /home/user/.oh-my-zsh/custom/themes/powerlevel10k/powerlevel10k.zsh-theme

# The agents' LLM configuration by the template's render-pi-config, without a key: the page runs it
# again after the Authentik login with the user's LiteLLM key (desktop/web/src/kakurai/session.ts),
# for pi, Codex, opencode and Hermes on https://llm.zad-giessen.de. Claude Code keeps its own
# login: the ANTHROPIC_* lines are dropped from llm-env.sh.
COPY guest/pistack/config/ /opt/pi-config/
COPY guest/pistack/render-pi-config.sh /usr/local/bin/render-pi-config
COPY guest/profile-llm.sh /etc/profile.d/kakurai-llm.sh
RUN chmod 0755 /usr/local/bin/render-pi-config \
    && setpriv --reuid 1000 --regid 1000 --init-groups env HOME=/home/user \
         ZAD_LLM_BASE_URL=https://llm.zad-giessen.de \
         /usr/local/bin/render-pi-config \
    && sed -i '/^export ANTHROPIC_/d' /home/user/.config/zad/llm-env.sh \
    && grep -q "^export ZAD_LLM_BASE_URL='https://llm.zad-giessen.de'" /home/user/.config/zad/llm-env.sh \
    && ! grep -q ANTHROPIC_ /home/user/.config/zad/llm-env.sh

# pi's extension packages as ansible-clients pins them (playbooks/group_vars/agents agent_pi_packages,
# without mem0), installed for the guest user; settings.json lists them.
COPY guest/pi-packages.txt /tmp/pi-packages.txt
RUN set -eux; \
    python3 -c 'import json, sys; p = sys.argv[1]; s = json.load(open(p)); s["packages"] = [l.strip() for l in open(sys.argv[2]) if l.strip()]; json.dump(s, open(p, "w"), indent=2)' \
      /home/user/.pi/agent/settings.json /tmp/pi-packages.txt; \
    chown 1000:1000 /home/user/.pi/agent/settings.json; \
    while read -r pkg; do \
      [ -n "$pkg" ] || continue; \
      setpriv --reuid 1000 --regid 1000 --init-groups env HOME=/home/user pi install --no-approve "$pkg"; \
    done < /tmp/pi-packages.txt; \
    rm /tmp/pi-packages.txt; \
    setpriv --reuid 1000 --regid 1000 --init-groups env HOME=/home/user pi list

# Node's compile cache for every shell (the agents are large bundles that V8 compiles on the
# emulated CPU at each start) and jiti's for pi's TypeScript extensions (jiti writes $TMPDIR/jiti;
# guest/profile-node.sh links it to this copy), filled once here for the agents' CLIs and pi's
# interactive start (`pi -p` loads every extension, then stops for want of a key); and the Wayland desktop for
# programs started from a terminal.
COPY guest/profile-node.sh /etc/profile.d/kakurai-node.sh
COPY guest/profile-wayland.sh /etc/profile.d/kakurai-wayland.sh
# zsh (the guest user's shell) reads no /etc/profile.d: its zshenv, read by every zsh, sources ours.
RUN printf '%s\n' 'for f in /etc/profile.d/kakurai-*.sh; do [ -r "$f" ] && . "$f"; done; unset f' >> /etc/zsh/zshenv \
    && setpriv --reuid 1000 --regid 1000 --init-groups env HOME=/home/user zsh -c '[ -n "$NODE_COMPILE_CACHE" ]'
RUN set -eux; \
    install -d -o 1000 -g 1000 /home/user/.cache /home/user/.cache/node-compile-cache; \
    rm -rf /tmp/jiti; \
    for cli in "pi --version" "claude --version" "codex --version" "opencode --version" "pi -p warm-up </dev/null || true"; do \
      setpriv --reuid 1000 --regid 1000 --init-groups env HOME=/home/user TMPDIR=/tmp \
        NODE_COMPILE_CACHE=/home/user/.cache/node-compile-cache sh -c "$cli" >/dev/null; \
    done; \
    test -n "$(ls -A /home/user/.cache/node-compile-cache)"; \
    test -n "$(ls -A /tmp/jiti)"; \
    mv /tmp/jiti /home/user/.cache/jiti; \
    chown -R 1000:1000 /home/user/.cache/jiti

# Host folders reach the guest through the browser's File System Access API (desktop/web
# src/kakurai/folder-fs.ts), which has no inode, ctime or Unix modes.
RUN git config --system core.trustctime false \
    && git config --system core.checkStat minimal \
    && git config --system core.fileMode false

# The distro name keeps this image's root changes apart from the stock Debian image's on the
# data disk (/data/distros/NAME); the image id marks a new build.
ARG KAKURAI_IMAGE_ID=kakurai-dev
RUN echo kakurai > /usr/lib/kw-distro \
    && echo "${KAKURAI_IMAGE_ID}" > /usr/lib/kw-image \
    && rm /usr/sbin/policy-rc.d \
    && rm -rf /var/cache/apt/archives/*.deb /var/cache/apt/*.bin /tmp/* /root/.npm /root/.cache

FROM tools AS image
# mkfs.erofs labels the root kwroot, which the base initramfs mounts. zstd with 128 KiB clusters
# as upstream, without fragments, which keep erofs-utils 1.8 on one compression thread. The root is
# bind-mounted (writable, the writes discarded), not copied, which keeps a second copy of it out
# of BuildKit's storage.
RUN --mount=type=bind,from=rootfs,target=/rootfs,rw \
    set -eux; \
    test "$(stat -c %u:%g /rootfs/home/user)" = 1000:1000; \
    test "$(cat /rootfs/usr/lib/kw-distro)" = kakurai; \
    : > /rootfs/etc/resolv.conf; \
    mkdir /out; \
    start=$(date +%s); \
    mkfs.erofs --quiet -L kwroot -zzstd,level=9 -C131072 /out/kakurai.erofs /rootfs; \
    echo "mkfs.erofs took $(( $(date +%s) - start )) s"; \
    fsck.erofs /out/kakurai.erofs; \
    du -sh /rootfs; ls -l /out

# The boot gate (guest/boot-gate.mjs): the image booted under unkernel's Node host without network,
# its user session, node, pi and the Hermes app as the page starts it checked. The erofs output
# depends on it: an image that fails the gate is never written out.
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS boot-gate
WORKDIR /src
COPY page/package.json page/package-lock.json page/
RUN cd page && npm ci --no-fund --no-audit
COPY desktop/web/src/apps/gui/hermes.ts desktop/web/src/apps/gui/hermes-web.ts desktop/web/src/apps/gui/
COPY guest/boot-gate.mjs guest/
RUN --mount=type=bind,from=image,source=/out,target=/image \
    mkdir /report && node guest/boot-gate.mjs /image/kakurai.erofs /report/boot-gate.txt

FROM --platform=linux/arm64 scratch AS erofs
COPY --from=image /out/kakurai.erofs /
COPY --from=boot-gate /report/boot-gate.txt /

# The page: dependencies first (they change less often), then the Nitro build with unkernel's
# kernel, GL renderer and Vulkan translator from the relay's unkernel package. The guest image is
# not part of it: the server answers /distros/kakurai.erofs from a GitLab artifact
# (KAKURAI_GUEST_ARTIFACT, desktop/web/server/distros.ts). The output is plain JavaScript and files,
# built once on the build platform for every target platform.
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS page
WORKDIR /src
COPY page/package.json page/package-lock.json page/
RUN cd page && npm ci --no-fund --no-audit
COPY desktop/package.json desktop/pnpm-lock.yaml desktop/pnpm-workspace.yaml desktop/
COPY desktop/web/package.json desktop/web/
COPY desktop/patches desktop/patches
RUN npm install -g --no-fund --no-audit "$(node -p "require('./desktop/package.json').packageManager")" \
    && cd desktop && pnpm install --frozen-lockfile
COPY desktop desktop
RUN cp page/node_modules/unkernel/THIRD-PARTY.md desktop/THIRD-PARTY.md \
    && cd desktop/web \
    && UNKERNEL_DIST=/src/page/node_modules/unkernel/dist \
       KW_KERNEL="$UNKERNEL_DIST/unkernel.wasm" KW_GL="$UNKERNEL_DIST" KW_VK="$UNKERNEL_DIST" \
       KW_SERVED_DISTROS=kakurai KW_WISP=/wisp/ \
       pnpm exec vite build

# The relay's runtime dependencies only.
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS relay
WORKDIR /relay
COPY page/package.json page/package-lock.json ./
RUN npm ci --omit=dev --no-fund --no-audit \
    && rm -rf node_modules/unkernel node_modules/@xterm \
    && find node_modules -type l ! -exec test -e {} \; -delete

# The server, configured by its environment (README.md): the page on PORT (Nitro, default 3000) as
# the default command (KAKURAI_OIDC_*, KAKURAI_GUEST_ARTIFACT), the relay with
# `node /app/relay/serve.mjs` (KAKURAI_HOST, KAKURAI_PORT, KAKURAI_ORIGIN, KAKURAI_OIDC_*,
# KAKURAI_RELAY_PORTS).
FROM ${NODE_IMAGE} AS server
WORKDIR /app
COPY --from=relay /relay/node_modules /app/relay/node_modules
COPY page/serve.mjs page/oidc-token.mjs page/package.json /app/relay/
COPY page/preview /app/relay/preview
COPY --from=page /src/desktop/web/.output /app/web
USER node
EXPOSE 3000 8077
CMD ["node", "/app/web/server/index.mjs"]
