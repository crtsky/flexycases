# The frontend is embedded with go:embed, so the final image is a single static
# Go binary plus a tiny Alpine base. Neo4j runs as a separate Compose service.
# Pull base images through a registry mirror by default; override REGISTRY to
# use Docker Hub directly (docker.io/library).
ARG REGISTRY=mirror.gcr.io/library
FROM ${REGISTRY}/golang:1.27-alpine AS build
WORKDIR /src

COPY go.mod go.sum ./
# Standard layer cache: this layer is reused while go.mod and go.sum stay the
# same. It works both with the legacy Docker builder (without buildx) and with
# BuildKit.
RUN go mod download

COPY . .
ARG VERSION=dev
RUN CGO_ENABLED=0 GOOS=linux go build \
    -trimpath \
    -ldflags="-s -w -X main.version=${VERSION}" \
    -o /out/flexycases \
    ./cmd/flexycases

FROM ${REGISTRY}/alpine:3.22
RUN apk add --no-cache ca-certificates tzdata \
    && addgroup -S app \
    && adduser -S -G app app
COPY --from=build /out/flexycases /usr/local/bin/flexycases

USER app
EXPOSE 8080
HEALTHCHECK --interval=20s --timeout=4s --start-period=8s --retries=5 \
    CMD wget -qO- http://127.0.0.1:8080/api/health >/dev/null || exit 1
ENTRYPOINT ["/usr/local/bin/flexycases"]
