# Agent stack files

Copies of `library/coder-pi-desktop` (commit `c67711e`): `install-pi-stack.sh`,
`render-pi-config.sh`, `hermes-desktop` and `config/` (without `mcp-extra.json`: its MCP servers,
LibreOffice and n8n, are not in this image), which the guest build runs and installs. The
guest's Powerlevel10k profile `../p10k.zsh` is a copy of ansible-clients' `roles/shell_zsh` (commit
`79cd42f`). The build needs nothing outside this repository.
