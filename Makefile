# Local TREK test instance for trek-packlist and trek-packlist-trip.
#   make up       from any state, including a fresh clone: install, set up, start, deploy
#   make restart  restart an instance that is already set up; keeps data and installed plugins
# The engine follows the existing state (pgdata/ present → postgres); override with ENGINE=.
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
ENGINE    ?= $(if $(wildcard $(TI)/pgdata),postgres,sqlite)
COMPOSE   := docker compose -f $(TI)/compose.yaml $(if $(filter postgres,$(ENGINE)),-f $(TI)/compose.postgres.yaml)
# Removing containers always names both files, so a postgres instance is stopped whatever ENGINE says.
COMPOSE_ALL := docker compose -f $(TI)/compose.yaml -f $(TI)/compose.postgres.yaml
CA         = $(shell mkcert -CAROOT)/rootCA.pem

.PHONY: help up restart start stop down reset deploy wait status logs e2e screenshots deps setup router

help: ## List the targets
	@grep -hE '^[a-z0-9 -]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make %-12s %s\n", $$1, $$2}'
	@echo "  engine: $(ENGINE) (ENGINE=sqlite|postgres; switch engines only after 'make reset')"

up: deps setup start wait deploy ## From scratch or any state: dependencies, .env, router, containers, plugins
	@echo "Up: $(BASE) ($(ENGINE)), login admin@trek.localhost / ADMIN_PASSWORD in $(TI)/.env"

restart: setup ## Restart a set-up instance without rebuilding; data and installed plugins are kept
	$(COMPOSE_ALL) down --remove-orphans
	$(ROUTER) ensure $(DOMAINS)
	$(COMPOSE) up -d
	@$(MAKE) --no-print-directory wait
	@echo "Restarted: $(BASE) ($(ENGINE))"

start: setup router ## Start the containers (no deploy)
	$(COMPOSE) up -d --remove-orphans

stop: ## Stop and remove the containers; data stays, the shared router keeps running
	$(COMPOSE_ALL) down --remove-orphans

down: stop ## Like stop, and stop the shared router too if no other project uses it
	$(ROUTER) release

router: ## Install/start the shared local router and its certificate for this project
	$(ROUTER) ensure $(DOMAINS)

reset: ## Stop and delete all instance data (asks; YES=1 skips the question)
	bash $(TI)/reset.sh $(if $(YES),--yes)

deploy: deps wait ## Build, pack, upload and activate both plugins, set the bridge secret
	npm run -s deploy:test-instance -- --trip-repo $(TRIP_REPO)

wait: ## Wait until TREK answers its health check (max. 3 min)
	@for i in $$(seq 1 90); do \
	  curl -sf --cacert "$(CA)" $(BASE)/api/health >/dev/null && { echo "TREK is up"; exit 0; }; \
	  sleep 2; \
	done; echo "TREK did not become healthy; see 'make logs'" >&2; exit 1

status: ## Show containers, router and health
	$(COMPOSE_ALL) ps
	$(ROUTER) status
	@curl -sf --cacert "$(CA)" $(BASE)/api/health && echo || echo "not reachable"

logs: ## Follow the TREK log
	$(COMPOSE) logs -f trek

e2e: deps wait ## Playwright smoke suite against the instance
	npx playwright install chromium
	npm run -s e2e

screenshots: deps wait ## Store screenshots of both plugins (run on a fresh instance after e2e)
	npx playwright install chromium
	TRIP_REPO=$(TRIP_REPO) npm run -s e2e:screenshots

deps: node_modules/.package-lock.json $(TRIP_REPO)/node_modules/.package-lock.json

node_modules/.package-lock.json: package-lock.json
	npm ci

$(TRIP_REPO)/node_modules/.package-lock.json: $(TRIP_REPO)/package-lock.json
	cd $(TRIP_REPO) && npm ci

$(TRIP_REPO)/package-lock.json:
	@echo "Trip plugin repository not found at $(TRIP_REPO) (set TRIP_REPO=...)" >&2; exit 1

setup: ## .env with generated secrets and data directories (idempotent)
	bash $(TI)/setup.sh
