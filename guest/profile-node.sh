# Node's compile cache: later starts of the agents' CLIs skip compiling their bundles again.
export NODE_COMPILE_CACHE="$HOME/.cache/node-compile-cache"
# jiti caches the TypeScript it compiles (pi's extensions) in $TMPDIR/jiti, and /tmp is empty after
# every boot: for the guest user that path is a link to the copy the image build filled.
if [ "$(id -u)" = 1000 ] && [ ! -e /tmp/jiti ]; then ln -s /home/user/.cache/jiti /tmp/jiti 2>/dev/null || true; fi
