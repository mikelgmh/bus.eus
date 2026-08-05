#!/bin/bash
set -euo pipefail

# Builds the OTP graph locally (street graph first, then transit on top).
# Requires: docker + the data files (run ./scripts/fetch-data.sh first).

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DATA_DIR="$ROOT/data"
IMAGE="${OTP_IMAGE:-opentripplanner/opentripplanner:latest}"
MEM="${OTP_MEM:-4g}"

[ -f "$DATA_DIR/osm.pbf" ] || { echo "Missing $DATA_DIR/osm.pbf. Run ./scripts/fetch-data.sh first."; exit 1; }

# Config must live in the data dir: the container mounts it over /var/opentripplanner,
# shadowing anything baked into the image.
cp "$ROOT/build-config.json" "$DATA_DIR/build-config.json"
cp "$ROOT/router-config.json" "$DATA_DIR/router-config.json"

echo "==> Building street graph..."
docker run --rm \
  -e JAVA_OPTS="-Xmx$MEM" \
  -v "$DATA_DIR:/var/opentripplanner" \
  "$IMAGE" --buildStreet --save

echo "==> Building transit graph..."
docker run --rm \
  -e JAVA_OPTS="-Xmx$MEM" \
  -v "$DATA_DIR:/var/opentripplanner" \
  "$IMAGE" --loadStreet --save

echo "==> Done. graph.obj written to $DATA_DIR"
ls -lh "$DATA_DIR"/graph.obj "$DATA_DIR"/streetGraph.obj
