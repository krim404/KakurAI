# The agents' LLM endpoint in login shells, as render-pi-config wrote it for the user.
if [ -r "$HOME/.config/zad/llm-env.sh" ]; then
  . "$HOME/.config/zad/llm-env.sh"
fi
