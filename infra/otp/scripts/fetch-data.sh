#!/bin/bash
set -euo pipefail

# Downloads the OSM extract and the Bizkaia GTFS feeds into ./data so the OTP
# container can build the graph. The API service mirrors this logic at runtime.

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DATA_DIR="$ROOT/data"
mkdir -p "$DATA_DIR/feeds"

OSM_URL="${OSM_URL:-https://download.geofabrik.de/europe/spain/pais-vasco-latest.osm.pbf}"

download() {
  local url="$1" dest="$2"
  if [ -s "$dest" ]; then
    echo "skip $dest (already present)"
    return
  fi
  echo "downloading $url -> $dest"
  curl -fL --retry 3 -o "$dest.tmp" "$url"
  mv "$dest.tmp" "$dest"
}

download "$OSM_URL" "$DATA_DIR/osm.pbf"
download "https://ctb-gtfs.s3.eu-south-2.amazonaws.com/bizkaibus.zip" "$DATA_DIR/feeds/bizkaibus-gtfs.zip"
download "https://ctb-gtfs.s3.eu-south-2.amazonaws.com/bilbobus.zip" "$DATA_DIR/feeds/bilbobus-gtfs.zip"
download "https://cms.metrobilbao.eus/es/get/open_data/horarios/es" "$DATA_DIR/feeds/metro-gtfs.zip"
download "https://ctb-gtfs.s3.eu-south-2.amazonaws.com/kbus.zip" "$DATA_DIR/feeds/kbus-gtfs.zip"

echo "All data present in $DATA_DIR"
ls -lh "$DATA_DIR" "$DATA_DIR/feeds"
