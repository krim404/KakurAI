#!/usr/bin/env bash
# Installs the pi.dev agent stack, mirroring the ansible roles dev_cli_tools and pi_agent
# from ~/GIT/ansible/clients/roles.
#
# Keep this file identical to the copy in the coder-pi-desktop repository; both images
# install the same stack on different bases.
#
# Everything lands under /opt, never in the user's home. The home directory is a
# persistent volume that gets mounted over the image's copy, so anything installed there
# at build time disappears on first start. Tools belong to the image, state to the volume.
#
# No API keys are baked in; render-pi-config.sh fills them from the environment at start.
set -euo pipefail

PI_VERSION="${PI_VERSION:?}"
RTK_VERSION="${RTK_VERSION:?}"
BUN_VERSION="${BUN_VERSION:?}"
UV_VERSION="${UV_VERSION:?}"
SPEC_KIT_VERSION="${SPEC_KIT_VERSION:?}"

export BUN_INSTALL=/opt/bun
export UV_INSTALL_DIR=/opt/bin
export UV_TOOL_DIR=/opt/uv-tools
export UV_TOOL_BIN_DIR=/opt/bin
export PATH="/opt/bun/bin:/opt/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
# bun and uv write caches relative to HOME; keep that out of the user's home too.
export HOME=/opt/build-home

mkdir -p /opt/bin /opt/bun "$HOME"

echo "==> bun ${BUN_VERSION}"
curl -fsSL https://bun.sh/install | bash -s "bun-v${BUN_VERSION}"
test -x /opt/bun/bin/bun

echo "==> uv ${UV_VERSION}"
curl -fsSL "https://astral.sh/uv/${UV_VERSION}/install.sh" | sh
test -x /opt/bin/uv

echo "==> spec-kit (specify) ${SPEC_KIT_VERSION}"
/opt/bin/uv tool install --from "git+https://github.com/github/spec-kit.git@${SPEC_KIT_VERSION}" specify-cli
test -x /opt/bin/specify
# The two agents these workspaces scaffold for, pi here and opencode in the desktop image, have to
# be among the integrations specify ships. The check runs through the tool's own interpreter, found
# from the symlink rather than from the tool directory name, and a release that drops either one
# fails the build instead of the first workshop.
"$(dirname "$(readlink -f /opt/bin/specify)")/python" -c \
  "import specify_cli.integrations.pi, specify_cli.integrations.opencode"

echo "==> rtk ${RTK_VERSION}"
case "$(uname -m)" in
  x86_64)  RTK_ASSET="rtk-x86_64-unknown-linux-musl.tar.gz" ;;
  aarch64) RTK_ASSET="rtk-aarch64-unknown-linux-gnu.tar.gz" ;;
  *) echo "unsupported architecture $(uname -m)" >&2; exit 1 ;;
esac
curl -fsSL "https://github.com/rtk-ai/rtk/releases/download/v${RTK_VERSION}/${RTK_ASSET}" \
  | tar -xz -C /usr/local/bin rtk
chmod 0755 /usr/local/bin/rtk

echo "==> pi ${PI_VERSION}"
/opt/bun/bin/bun add --global "@earendil-works/pi-coding-agent@${PI_VERSION}"
test -x /opt/bun/bin/pi
/opt/bun/bin/pi --version

# The build cache is not needed at runtime.
rm -rf /opt/build-home
chmod -R a+rX /opt/bun /opt/bin /opt/uv-tools

echo "==> done"
