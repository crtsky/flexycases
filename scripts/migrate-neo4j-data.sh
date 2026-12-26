#!/usr/bin/env sh
# One-time migration from the old Compose named volume to ./data/neo4j.
# The old volume is left in place as a fallback. Run from the project root.
set -eu

cd "$(dirname "$0")/.."
VOLUME="${1:-flexycases_neo4j_data}"
TARGET="data/neo4j"

if ! docker volume inspect "$VOLUME" >/dev/null 2>&1; then
  echo "Volume $VOLUME not found. Nothing to migrate."
  exit 1
fi

if [ -n "$(ls -A "$TARGET" 2>/dev/null | grep -v '^\.gitkeep$' || true)" ]; then
  echo "$TARGET is not empty. Refusing to overwrite existing data."
  exit 1
fi

echo "Stopping services..."
docker compose down

echo "Copying $VOLUME -> $TARGET..."
mkdir -p "$TARGET"
docker run --rm \
  -v "$VOLUME":/from:ro \
  -v "$PWD/$TARGET":/to \
  alpine:3.22 sh -c 'cp -a /from/. /to/'

# Official Neo4j image runs as uid/gid 7474.
docker run --rm -v "$PWD/$TARGET":/to alpine:3.22 chown -R 7474:7474 /to

echo "Starting services with $TARGET..."
docker compose up -d --build
echo "Migration complete. Old volume $VOLUME was left untouched."
