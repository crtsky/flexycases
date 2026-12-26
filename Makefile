.PHONY: build test fmt vet run up down logs ps smoke demo clean

GO ?= go
BASE_URL ?= http://localhost:8080

build:
	CGO_ENABLED=0 $(GO) build -trimpath -o bin/flexycases ./cmd/flexycases

test:
	$(GO) test ./...

fmt:
	$(GO) fmt ./...

vet:
	$(GO) vet ./...

run:
	$(GO) run ./cmd/flexycases

up:
	docker compose up -d --build

down:
	docker compose down

logs:
	docker compose logs -f app

ps:
	docker compose ps

smoke:
	BASE_URL=$(BASE_URL) node scripts/smoke.mjs

demo:
	BASE_URL=$(BASE_URL) node scripts/demo.mjs

clean:
	rm -rf bin
