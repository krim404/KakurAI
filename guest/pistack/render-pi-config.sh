#!/usr/bin/env bash
# Renders the pi.dev runtime configuration into the user's home.
#
# Runs on every container start, never at build time: the HRZ API key is a real credential
# and must not end up in a registry layer. It arrives as an environment variable, from a
# per-workspace Coder parameter.
#
# The home directory is a persistent volume, so this only writes files that are safe
# to overwrite. settings.json is user-editable and therefore only seeded once.
set -euo pipefail

PI_DIR="${HOME}/.pi/agent"
SEED="/opt/pi-config"
ENV_FILE="${HOME}/.config/zad/llm-env.sh"
SOURCE_LINE='[ -r "$HOME/.config/zad/llm-env.sh" ] && source "$HOME/.config/zad/llm-env.sh"'
SECRETS_LINE='[ -r "$HOME/.config/zad/agent-secrets.sh" ] && source "$HOME/.config/zad/agent-secrets.sh"'

HRZ_BASE_URL="${HRZ_BASE_URL:-https://api.hrz.uni-giessen.de/v1}"
ZAD_LLM_BASE_URL="${ZAD_LLM_BASE_URL:-http://litellm.llm.svc.cluster.local:4000}"
SEARXNG_URL="${SEARXNG_URL:-https://search.lan}"

mkdir -p "$PI_DIR/skills"

# The home directory is a volume mounted over the image, so /etc/skel never reaches it.
# Seed the shell configuration once and leave it editable afterwards.
for rc in .zshrc .zshenv; do
  if [ ! -f "${HOME}/${rc}" ] && [ -f "/etc/skel/${rc}" ]; then
    cp "/etc/skel/${rc}" "${HOME}/${rc}"
  fi
done

# Credentials belong in their own file, not in the user-editable .zshrc. Homes created before
# this existed carry a .zshrc without the source line, so it is appended when missing.
mkdir -p "$(dirname "$ENV_FILE")"
umask 077
cat > "$ENV_FILE" <<EOF
export HRZ_API_KEY='${HRZ_API_KEY:-}'
export HRZ_BASE_URL='${HRZ_BASE_URL}'
export ZAD_LLM_API_KEY='${ZAD_LLM_API_KEY:-}'
export ZAD_LLM_BASE_URL='${ZAD_LLM_BASE_URL}'
export SEARXNG_URL='${SEARXNG_URL}'
EOF

# Claude Code speaks to exactly one endpoint, so the keys are ranked: ZAD first, HRZ second.
# The base URL carries no /v1, the client appends the path itself and would otherwise ask for
# /v1/v1/messages.
#
# The aliases carry no provider prefix. HRZ serves both spellings, but only the bare one matches
# the model registry the client carries, and that registry is what grants a window wider than
# 200k. The [1m] suffix on the HRZ opus is a client convention rather than a wire name: the client
# strips it and sends the context-1m-2025-08-07 beta header instead.
#
# Without either key the block is left out rather than written empty, so the client falls back to
# an Anthropic login instead of failing against an endpoint that is not there.
if [ -n "${ZAD_LLM_API_KEY:-}" ]; then
  cat >> "$ENV_FILE" <<EOF
export ANTHROPIC_BASE_URL='${ZAD_LLM_BASE_URL%/}'
export ANTHROPIC_AUTH_TOKEN='${ZAD_LLM_API_KEY}'
export ANTHROPIC_DEFAULT_OPUS_MODEL='claude-opus-5-5'
export ANTHROPIC_DEFAULT_SONNET_MODEL='claude-sonnet-5-5'
export ANTHROPIC_DEFAULT_HAIKU_MODEL='claude-haiku-5-5'
EOF
elif [ -n "${HRZ_API_KEY:-}" ]; then
  anthropic_base="${HRZ_BASE_URL%/}"
  anthropic_base="${anthropic_base%/v1}"
  cat >> "$ENV_FILE" <<EOF
export ANTHROPIC_BASE_URL='${anthropic_base}'
export ANTHROPIC_AUTH_TOKEN='${HRZ_API_KEY}'
export ANTHROPIC_DEFAULT_OPUS_MODEL='claude-opus-5[1m]'
export ANTHROPIC_DEFAULT_SONNET_MODEL='claude-sonnet-5'
export ANTHROPIC_DEFAULT_HAIKU_MODEL='claude-haiku-4-5'
EOF
fi

umask 022
chmod 0600 "$ENV_FILE"

# Both credential files are sourced from .zshrc. A home created before one of them existed carries
# a .zshrc without its line, so the line is appended when missing.
append_source_line() {
  rc="$1"
  marker="$2"
  line="$3"
  [ -f "${HOME}/${rc}" ] || return 0
  if ! grep -qF "$marker" "${HOME}/${rc}"; then
    printf '\n%s\n' "$line" >> "${HOME}/${rc}"
    echo "[pi-config] appended the ${marker} source line to an existing ${rc}"
  fi
}

append_source_line .zshrc  'zad/llm-env.sh'       "$SOURCE_LINE"
# .zshenv, not .zshrc: zsh reads .zshrc only for interactive shells, and the panel launchers start
# the agent through `zsh -lc`, which is a login shell but not an interactive one.
append_source_line .zshenv 'zad/agent-secrets.sh' "$SECRETS_LINE"

if [ -z "${HRZ_API_KEY:-}" ]; then
  echo "[pi-config] HRZ_API_KEY unset" >&2
fi

# Seed once, then leave alone: the user may add packages or switch models.
# Images that need extra packages drop a settings-extra.json next to the seed; its "packages"
# are appended, the same way mcp-extra.json extends the MCP server list below.
if [ ! -f "$PI_DIR/settings.json" ]; then
  python3 - "$SEED" "$PI_DIR/settings.json" <<'PY'
import json, os, sys

seed, target = sys.argv[1], sys.argv[2]
with open(f"{seed}/settings.json") as fh:
    settings = json.load(fh)

extra = f"{seed}/settings-extra.json"
if os.path.exists(extra):
    with open(extra) as fh:
        for pkg in json.load(fh).get("packages", []):
            if pkg not in settings["packages"]:
                settings["packages"].append(pkg)

with open(target, "w") as fh:
    json.dump(settings, fh, indent=2)
PY
fi

# With a ZAD key the agent defaults to the guarded Qwen alias: LiteLLM runs the agent-guard checks
# (shell rules, prompt-injection classifier, AgentDoG judge) on it, and it exists only there. The
# unguarded models stay in the picker. Applied once per home (stamp) and only to the entries that
# still name the plain cluster Qwen.
GUARD_STAMP="${HOME}/.config/zad/.pi-guarded-default-v1"
if [ -n "${ZAD_LLM_API_KEY:-}" ] && [ ! -f "$GUARD_STAMP" ]; then
  python3 - "$PI_DIR/settings.json" <<'PY'
import json, sys

PLAIN = {("kubeai", "qwen38-flash-next"), ("zad", "kubeai/qwen38-flash-next")}
GUARDED_PROVIDER, GUARDED_MODEL = "zad", "kubeai/qwen38-flash-next-guarded"
PLAIN_REFS = {"kubeai/qwen38-flash-next", "zad/kubeai/qwen38-flash-next"}

path = sys.argv[1]
with open(path) as fh:
    settings = json.load(fh)

changed = False
if (settings.get("defaultProvider"), settings.get("defaultModel")) in PLAIN:
    settings["defaultProvider"], settings["defaultModel"] = GUARDED_PROVIDER, GUARDED_MODEL
    changed = True
subagents = settings.get("subagents") or {}
if subagents.get("defaultModel") in PLAIN_REFS:
    subagents["defaultModel"] = f"{GUARDED_PROVIDER}/{GUARDED_MODEL}"
    changed = True
for override in (subagents.get("agentOverrides") or {}).values():
    if override.get("model") in PLAIN_REFS:
        override["model"] = f"{GUARDED_PROVIDER}/{GUARDED_MODEL}"
        changed = True

if changed:
    with open(path, "w") as fh:
        json.dump(settings, fh, indent=2)
    print("[pi-config] default model set to the guarded Qwen alias")
PY
  touch "$GUARD_STAMP"
fi
# settings.json is seeded once and then left to the user, so a home created while an older model
# was current keeps naming it, in the subagent entries as well as the top level. Only a retired id
# is rewritten here; every other choice made in the file stays untouched.
python3 - "$PI_DIR/settings.json" <<'PY'
import sys

RETIRED = {"qwen35-chat": "qwen38-flash-next", "mistral-medium-35-chat": "qwen38-flash-next"}

path = sys.argv[1]
with open(path) as fh:
    text = fh.read()

new = text
for old, current in RETIRED.items():
    new = new.replace(old, current)

if new != text:
    with open(path, "w") as fh:
        fh.write(new)
    print("[pi-config] rewrote retired model ids in settings.json")
PY

if [ ! -f "$PI_DIR/pi-permissions.jsonc" ]; then
  cp "$SEED/pi-permissions.jsonc" "$PI_DIR/pi-permissions.jsonc"
fi

# Always regenerated: it carries the credential and must follow the environment.
#
# Built by loading the template as JSON and setting the two fields, never by substituting text.
# The key is user input from a Coder parameter, and a pasted terminal buffer once landed in it and
# produced a models.json that pi refused to parse at all, taking every provider down with it.
# Serialising means any value at all stays inside its string.
python3 - "$SEED/models.json.tmpl" "$PI_DIR/models.json" <<'PY'
import json, os, sys

with open(sys.argv[1]) as fh:
    models = json.load(fh)

providers = models["providers"]

hrz = providers["hrz"]
hrz["apiKey"] = os.environ.get("HRZ_API_KEY", "")
hrz["baseUrl"] = os.environ.get("HRZ_BASE_URL", "https://api.hrz.uni-giessen.de/v1")

zad = providers["zad"]
zad["apiKey"] = os.environ.get("ZAD_LLM_API_KEY", "")
zad["baseUrl"] = (
    os.environ.get("ZAD_LLM_BASE_URL", "http://litellm.llm.svc.cluster.local:4000").rstrip("/")
    + "/v1"
)

# pi rejects the whole file when a provider carries an empty apiKey
# ("must not have fewer than 1 characters"), and one bad provider takes every other one with it.
# A provider without a credential is dropped instead: the user adds it back through /login or by
# editing this file, and the template ships it again on the next start once a key is present.
for name in [n for n, p in providers.items() if p.get("apiKey") == ""]:
    del providers[name]
    print(f"[pi-config] no key for the {name} provider, left out of models.json")

with open(sys.argv[2], "w") as fh:
    json.dump(models, fh, indent=2)
os.chmod(sys.argv[2], 0o600)
PY

# MCP servers. Images that carry their own drop a mcp-extra.json next to the seed.
#
# Written from the seed alone. Credentials an MCP server needs are not configured here: the stdio
# child inherits the environment of the agent that starts it, and agent-key is what puts them
# there.
python3 - <<'PY'
import json, os

home = os.environ["HOME"]
servers = {}

extra = "/opt/pi-config/mcp-extra.json"
if os.path.exists(extra):
    with open(extra) as fh:
        servers.update(json.load(fh))

path = f"{home}/.pi/agent/mcp.json"
with open(path, "w") as fh:
    json.dump({"mcpServers": servers}, fh, indent=2)
os.chmod(path, 0o600)
print(f"[pi-config] {len(servers)} MCP server(s) configured")
PY

# Packages belong to the image. They are installed into a seed agent directory at build time, so a
# fresh home starts with them instead of fetching them on the first run. Only a home that has none
# is filled; from then on the tree belongs to the user and to `pi update --extensions`. The seed is
# absent in images that do not build it, and then this does nothing.
# Every directory the seed carries, not a fixed list: extensions keep their own state directories
# there too, and caveman's is what holds the skill it would otherwise clone on first use.
SEED_AGENT="/opt/pi-seed/.pi/agent"
if [ -d "$SEED_AGENT" ]; then
  for seeded in "$SEED_AGENT"/*/; do
    [ -d "$seeded" ] || continue
    name="$(basename "$seeded")"
    if [ ! -d "${PI_DIR}/${name}" ]; then
      cp -r "$seeded" "${PI_DIR}/${name}"
      echo "[pi-config] seeded ${name} from the image"
    fi
  done
fi

echo "[pi-config] rendered into ${PI_DIR}"
