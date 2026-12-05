# The page's Wayland desktop for programs started from a terminal (the launcher's apps have it
# already): its socket in the user's runtime directory.
if [ -z "${WAYLAND_DISPLAY:-}" ] && [ -S "/run/user/$(id -u)/wayland-0" ]; then
  export XDG_RUNTIME_DIR="/run/user/$(id -u)" WAYLAND_DISPLAY=wayland-0 XDG_SESSION_TYPE=wayland
fi
