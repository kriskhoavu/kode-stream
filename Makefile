# Two lanes: `make up` runs a Docker stack, `make dev-up` runs the native server
# through run.sh. The lane verbs live in the vendored docker-local.mk and dev-local.mk.

GO ?= go
NPM ?= npm

.DEFAULT_GOAL := help

# Docker lane

# The stack is the server's own setting: none (the default) or oauth2_proxy. `make up KODE_STREAM_AUTH_MODE=oauth2_proxy`
# runs the other one. The lane's own sub-makes name the stack themselves.
KODE_STREAM_AUTH_MODE ?= none
STACKS := none oauth2_proxy
STACK := $(KODE_STREAM_AUTH_MODE)

# One person's server: nobody signs in, and every capability is on unless KODE_STREAM_DISABLE turns it off.
DIR_none := deploy/docker/local/none
FILE_none := compose.yaml
URL_none := http://127.0.0.1:$(or $(KODE_STREAM_LOCAL_PORT),4317)
PROBE_none := $(URL_none)/api/health
# The script checks the workspace mount before compose up.
UP_none := deploy/docker/local/none/run.sh

# A server with sign-in: people sign in through OAuth2Proxy and Keycloak.
DIR_oauth2_proxy := deploy/docker/local/oauth2_proxy
FILE_oauth2_proxy := compose.yaml
URL_oauth2_proxy := $(or $(KODE_STREAM_PUBLIC_URL),http://kode-stream.localhost:$(or $(KODE_STREAM_LOCAL_PORT),4318))
PROBE_oauth2_proxy := $(URL_oauth2_proxy)/api/health
# The script starts the stack, waits for health and turns the harness on.
UP_oauth2_proxy := deploy/docker/local/oauth2_proxy/run.sh

# Both stacks are the same product, so `up-all` starts the server without sign-in only.
ALL_STACKS := none

include docker-local.mk

# Native lane

DEV_START := ./run.sh start
DEV_STOP := ./run.sh stop
DEV_RESTART := ./run.sh restart
DEV_PS := ./run.sh status
DEV_LOGS := tail -f .run/kode-stream.log
DEV_BUILD := $(NPM) run build && $(GO) build -o bin/kode-stream ./cmd/kode-stream

include dev-local.mk

# Verification

.PHONY: build binary typecheck test race verify smoke-storage image-check measure-store help

build:
	$(NPM) run build

binary:
	$(GO) build -o bin/kode-stream ./cmd/kode-stream

typecheck:
	$(NPM) run typecheck

test:
	$(NPM) test
	$(GO) test ./...

race:
	$(GO) test -race ./...

smoke-storage:
	./run.sh smoke-storage

verify: typecheck test race build

# Needs Docker and takes minutes, so it is not part of verify.
image-check:
	scripts/image-check.sh

# The claim loops and the board's reads together on one SQLite store, held to the limits in plans/platform/KS-009.
measure-store:
	scripts/measure-store.sh

help: docker-help
	@printf '\n'
	@$(MAKE) --no-print-directory dev-help
	@printf '\nVerification\n\n'
	@printf '  make verify           typecheck, test, race, build\n'
	@printf '  make build            frontend bundle\n'
	@printf '  make binary           go build ./cmd/kode-stream\n'
	@printf '  make test             vitest and go test\n'
	@printf '  make smoke-storage    native start on an empty data directory, store health checked\n'
	@printf '  make measure-store    claim loops and board reads on one SQLite store, against their limits\n'
	@printf '  make image-check      build the image on both runtime bases, probe it on the native platform\n'
	@printf '\n'
	@$(MAKE) --no-print-directory stacks
