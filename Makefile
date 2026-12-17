# Local TREK test instance for trek-packlist and trek-packlist-trip.
#   make up       from any state, including a fresh clone: install, set up, start, deploy
#   make restart  restart an instance that is already set up; keeps data and installed plugins
# TREK runs on SQLite or Postgres: ENGINE=postgres on the first start; the choice is
# kept in dev/test-instance/.engine until 'make reset'. Postgres always runs, also for
# the unit tests (make test).
# Routing: the shared local router (dev/local-router) installs itself into the user
# profile on first use and serves https://trek.localhost for this project.

SHELL := bash
.SHELLFLAGS := -euo pipefail -c
.DEFAULT_GOAL := help

TI        := dev/test-instance
TRIP_REPO ?= ../TREK-packlist-trip
DOMAINS   := trek.localhost
BASE      := https://trek.localhost
ROUTER    := dev/local-router/local-router
SAVED_ENGINE := $(shell cat $(TI)/.engine 2>/dev/null)
ENGINE    ?= $(or $(SAVED_ENGINE),sqlite)
COMPOSE   := docker compose -f $(TI)/compose.yaml
CA         = $(shell mkcert -CAROOT)/rootCA.pem
# Values from .env, read when a recipe runs (after setup created the file). Passed to
# docker compose and vitest through the environment, never on a command line.
env_value  = $(shell grep -m1 '^$(1)=' $(TI)/.env 2>/dev/null | cut -d= -f2- | sed -E "s/^(['\"])(.*)\1$$/\2/")
export TREK_DB_URL = $(if $(filter postgres,$(ENGINE)),postgres://trek:$(call env_value,POSTGRES_PASSWORD)@db:5432/trek?sslmode=disable)
TEST_PG_URL = postgres://postgres:$(call env_value,POSTGRES_ADMIN_PASSWORD)@127.0.0.1:55432/packlist

.PHONY: help up restart start stop down reset deploy wait status logs seed e2e screenshots deps setup router engine test test-db

help: ## List the targets
	@grep -hE '^[a-z0-9 -]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make %-12s %s\n", $$1, $$2}'
	@echo "  engine: $(ENGINE) (ENGINE=sqlite|postgres on the first start; switch only after 'make reset')"

up: deps setup start wait deploy seed ## From scratch or any state: dependencies, .env, router, containers, plugins, test data
	@echo "Up: $(BASE) ($(ENGINE)), login admin@trek.localhost / ADMIN_PASSWORD in $(TI)/.env"

restart: setup engine ## Restart a set-up instance without rebuilding; data and installed plugins are kept
	$(COMPOSE) down --remove-orphans
	$(ROUTER) ensure $(DOMAINS)
	$(COMPOSE) up -d
	@$(MAKE) --no-print-directory wait
	@echo "Restarted: $(BASE) ($(ENGINE))"

start: setup engine router ## Start the containers (no deploy)
	$(COMPOSE) up -d --remove-orphans

stop: ## Stop and remove the containers; data stays, the shared router keeps running
	$(COMPOSE) down --remove-orphans

down: stop ## Like stop, and stop the shared router too if no other project uses it
	$(ROUTER) release

# TREK keeps its data per engine; switching on existing data would mix the two.
engine:
	@if [ -n "$(SAVED_ENGINE)" ] && [ "$(SAVED_ENGINE)" != "$(ENGINE)" ]; then \
	  echo "The instance runs on $(SAVED_ENGINE); run 'make reset' before switching to $(ENGINE)." >&2; exit 1; \
	fi
	@echo "$(ENGINE)" > $(TI)/.engine

router: ## Install/start the shared local router and its certificate for this project
	$(ROUTER) ensure $(DOMAINS)

reset: ## Stop and delete all instance data (asks; YES=1 skips the question)
	bash $(TI)/reset.sh $(if $(YES),--yes)

deploy: deps wait ## Build, pack, upload and activate both plugins, set the bridge secret
	npm run -s deploy:test-instance -- --trip-repo $(TRIP_REPO)

wait: ## Wait until TREK answers its health check (max. 3 min)
	@[ -f "$(CA)" ] || { echo "No mkcert CA at $(CA); run 'mkcert -install' once." >&2; exit 1; }
	@for i in $$(seq 1 90); do \
	  curl -sf --cacert "$(CA)" $(BASE)/api/health >/dev/null && { echo "TREK is up"; exit 0; }; \
	  sleep 2; \
	done; echo "TREK did not become healthy; see 'make logs'" >&2; exit 1

status: ## Show containers, router and health
	$(COMPOSE) ps
	$(ROUTER) status
	@curl -sf --cacert "$(CA)" $(BASE)/api/health && echo || echo "not reachable"

logs: ## Follow the TREK log
	$(COMPOSE) logs -f trek

seed: deps wait ## Test data: no password prompt for admin and anna, anna's closet and a list shared with admin
	npx playwright install chromium
	npm run -s e2e:seed

e2e: deps wait ## Playwright smoke suite against the instance
	npx playwright install chromium
	npm run -s e2e

screenshots: deps wait ## Store screenshots of both plugins (run on a fresh instance after e2e)
	npx playwright install chromium
	TRIP_REPO=$(TRIP_REPO) npm run -s e2e:screenshots

test: export PG_URL = $(TEST_PG_URL)
test: deps test-db ## Unit tests of both plugins; Gear Closet on SQLite and Postgres
	npx vitest run
	cd $(TRIP_REPO) && npx vitest run

# The unit tests create a schema per test file in their own database next to TREK's.
test-db: setup
	$(COMPOSE) up -d --wait db
	@$(COMPOSE) exec -T db psql -U postgres -tAc "SELECT 1 FROM pg_database WHERE datname = 'packlist'" | grep -q 1 \
	  || $(COMPOSE) exec -T db createdb -U postgres packlist

deps: node_modules/.package-lock.json $(TRIP_REPO)/node_modules/.package-lock.json

node_modules/.package-lock.json: package-lock.json
	npm ci

$(TRIP_REPO)/node_modules/.package-lock.json: $(TRIP_REPO)/package-lock.json
	cd $(TRIP_REPO) && npm ci

$(TRIP_REPO)/package-lock.json:
	@echo "Trip plugin repository not found at $(TRIP_REPO) (set TRIP_REPO=...)" >&2; exit 1

setup: ## .env with generated secrets and data directories (idempotent)
	bash $(TI)/setup.sh
