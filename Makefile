# Two lanes: `make up` runs a Docker stack, `make dev-up` runs the native server
# through run.sh. The lane verbs live in the vendored docker-local.mk and dev-local.mk.

GO ?= go
NPM ?= npm

.DEFAULT_GOAL := help

# Docker lane

STACKS := no-sign-in shared-server
STACK ?= no-sign-in

# One person's server: nobody signs in, and every capability is on unless KODE_STREAM_DISABLE turns it off.
DIR_no-sign-in := deploy/docker/local/no-sign-in
FILE_no-sign-in := compose.yaml
URL_no-sign-in := http://127.0.0.1:$(or $(KODE_STREAM_LOCAL_PORT),4317)
# /api/health reports database status only, so it answers 503 under datadir storage.
PROBE_no-sign-in := $(URL_no-sign-in)/
# The script checks the storage option and the workspace mount before compose up.
UP_no-sign-in := deploy/docker/local/no-sign-in/run.sh

# A shared server: people sign in through OAuth2Proxy and Keycloak.
DIR_shared-server := deploy/docker/local/shared-server
FILE_shared-server := compose.yaml
URL_shared-server := $(or $(KODE_STREAM_CLOUD_URL),http://kode-stream.localhost:4318)
PROBE_shared-server := $(URL_shared-server)/api/health
# The script starts the stack, waits for health and turns the harness on.
UP_shared-server := deploy/docker/local/shared-server/run.sh

# Both stacks are the same product, so `up-all` starts the server without sign-in only.
ALL_STACKS := no-sign-in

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

.PHONY: build binary typecheck test race verify smoke-storage test-postgres image-check measure-store help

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
	scripts/measure-shared-store.sh

# The Postgres suites skip without a database. Each runs in a schema of its own and drops it.
test-postgres:
	@test -n "$$KODE_STREAM_DATABASE_URL" || { echo 'Set KODE_STREAM_DATABASE_URL to a running Postgres.' >&2; exit 2; }
	$(GO) test -count=1 ./internal/storage/... ./internal/server/...

help: docker-help
	@printf '\n'
	@$(MAKE) --no-print-directory dev-help
	@printf '\nVerification\n\n'
	@printf '  make verify           typecheck, test, race, build\n'
	@printf '  make build            frontend bundle\n'
	@printf '  make binary           go build ./cmd/kode-stream\n'
	@printf '  make test             vitest and go test\n'
	@printf '  make smoke-storage    native start under both storage options\n'
	@printf '  make test-postgres    the Postgres suites, against KODE_STREAM_DATABASE_URL\n'
	@printf '  make measure-store    claim loops and board reads on one SQLite store, against their limits\n'
	@printf '  make image-check      build the image on both runtime bases, probe it on the native platform\n'
	@printf '\n'
	@$(MAKE) --no-print-directory stacks
