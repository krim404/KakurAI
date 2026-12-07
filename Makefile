# KakurAI
#
#   make start          install dependencies, start the relay and the page on http://127.0.0.1:8080
#   make image [BUILDER=<buildx builder>]
#                       build the guest image into build/next/
#   make install-image  move build/next/kakurai.erofs to build/kakurai.erofs (stop running guests first)
#   make check          the CI checks
#
# The login is configured by KAKURAI_OIDC_ISSUER, KAKURAI_OIDC_CLIENT_ID and KAKURAI_OIDC_SCOPE in the
# environment of `make start` (README.md).

PNPM_PACKAGE := $(shell node -p "require('./desktop/package.json').packageManager")
PNPM := $(if $(shell command -v pnpm),pnpm,npx --yes $(PNPM_PACKAGE))
# unkernel's kernel, GL renderer and Vulkan translator, relative to desktop/web/.
UNKERNEL_DIST := ../../page/node_modules/unkernel/dist
IMAGE := build/kakurai.erofs
NEXT := build/next
PLATFORM := linux/arm64

.PHONY: start deps image install-image check

start: deps desktop/distros/kakurai.erofs
	@node page/serve.mjs & relay=$$!; trap "kill $$relay 2>/dev/null" EXIT; \
	cd desktop/web && KW_KERNEL=$(UNKERNEL_DIST)/unkernel.wasm KW_DISTROS=../distros \
		KW_GL=$(UNKERNEL_DIST) KW_VK=$(UNKERNEL_DIST) KW_WISP=/wisp/ $(PNPM) exec vite

deps: page/node_modules/.package-lock.json desktop/node_modules/.modules.yaml

page/node_modules/.package-lock.json: page/package-lock.json
	cd page && npm ci

desktop/node_modules/.modules.yaml: desktop/pnpm-lock.yaml
	cd desktop && $(PNPM) install --frozen-lockfile

desktop/distros/kakurai.erofs: | $(IMAGE)
	mkdir -p desktop/distros && ln -sf ../../$(IMAGE) $@

$(IMAGE):
	@echo "No guest image at $(IMAGE). Build one: make image && make install-image" >&2; exit 1

image:
	docker buildx build $(if $(BUILDER),--builder $(BUILDER)) --platform $(PLATFORM) \
		--build-arg KAKURAI_IMAGE_ID=kakurai-$$(date +%Y%m%d%H%M) \
		--target erofs --progress plain --output type=local,dest=$(NEXT) .

install-image:
	mv $(NEXT)/kakurai.erofs $(IMAGE)

check: deps
	cd desktop && $(PNPM) typecheck:web && node --test web/test/artifact.test.ts web/test/http.test.ts web/test/hermes.test.ts web/test/image-store.test.ts
	cd page && for f in serve.mjs oidc-token.mjs guest-web.js guest-websocket.js preview/*.js; do node --check "$$f"; done && node --test test/*.test.mjs
