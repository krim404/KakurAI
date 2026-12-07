# Node's compile cache: later starts of the agents' CLIs skip compiling their bundles again.
export NODE_COMPILE_CACHE="$HOME/.cache/node-compile-cache"
# The extensions jiti tries for an import without one (pi's TypeScript extensions); its default
# lists nine. shortcut: an extensionless import of a .tsx, .mts or .cts file does not resolve; add
# the extension here when a pi extension needs one.
export JITI_EXTENSIONS='[".ts",".js",".mjs",".cjs"]'
# jiti caches the TypeScript it compiles (pi's extensions) in $TMPDIR/jiti, and /tmp is empty after
# every boot: for the guest user that path is a link to the copy the image build filled.
if [ "$(id -u)" = 1000 ] && [ ! -e /tmp/jiti ]; then ln -s /home/user/.cache/jiti /tmp/jiti 2>/dev/null || true; fi
