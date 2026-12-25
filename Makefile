SHELL := /usr/bin/env bash

.PHONY: help bootstrap-local bootstrap-cloud verify dev test typecheck config-check policies build-prod

help:
	@echo "Alvos disponíveis da Internal Developer Platform:"
	@echo "  make bootstrap-local   - Instala/reconcilia toda a stack no Kind (Crossplane, MRAP, Kyverno, Argo CD, Floci, GCP Emulator)"
	@echo "  make bootstrap-cloud   - Instala/reconcilia a stack em cluster cloud real (EKS/GKE, sem emuladores)"
	@echo "  make verify            - Executa smoke checks de saúde e governança no cluster"
	@echo "  make policies          - Aplica (kubectl apply -k) todas as ValidatingPolicies Kyverno"
	@echo "  make dev               - Carrega .env + K8S_URL/K8S_SA_TOKEN e inicia o Backstage localmente"
	@echo "  make test              - Executa testes Jest e typecheck TypeScript do Backstage"
	@echo "  make config-check      - Valida app-config.yaml (+ app-config.production.yaml)"
	@echo "  make build-prod        - Compila o bundle de produção do backend Backstage"

bootstrap-local:
	bash scripts/bootstrap-cluster.sh --mode local

bootstrap-cloud:
	bash scripts/bootstrap-cluster.sh --mode cloud

verify:
	bash scripts/verify-cluster.sh --mode local

policies:
	kubectl apply -k policies/
	kubectl wait --for=jsonpath='{.status.conditionStatus.ready}'=true validatingpolicies.policies.kyverno.io --all --timeout=90s

dev:
	bash scripts/start-dev.sh

typecheck:
	npx tsc --noEmit

test: typecheck
	yarn test --watchAll=false

config-check:
	set -a; [ -f .env ] && source .env; set +a; eval "$$(bash scripts/k8s-env.sh)"; npx backstage-cli config:check

build-prod:
	yarn build:backend
