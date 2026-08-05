#!/bin/bash
set -e

DATA_DIR=/var/opentripplanner
GRAPH="$DATA_DIR/graph.obj"
STREET_GRAPH="$DATA_DIR/streetGraph.obj"
OSM="$DATA_DIR/osm.pbf"
TRIGGER="$DATA_DIR/.rebuild"
JAVA_OPTS="${JAVA_OPTS:--Xmx4g}"

# Fuentes de datos (mismas que scripts/fetch-data.sh y el servicio de la API).
OSM_URL="${OSM_URL:-https://download.geofabrik.de/europe/spain/pais-vasco-latest.osm.pbf}"
BIZKAIBUS_URL="${BIZKAIBUS_URL:-https://ctb-gtfs.s3.eu-south-2.amazonaws.com/bizkaibus.zip}"
BILBOBUS_URL="${BILBOBUS_URL:-https://ctb-gtfs.s3.eu-south-2.amazonaws.com/bilbobus.zip}"
KBUS_URL="${KBUS_URL:-https://ctb-gtfs.s3.eu-south-2.amazonaws.com/kbus.zip}"
METRO_URL="${METRO_URL:-https://cms.metrobilbao.eus/es/get/open_data/horarios/es}"

log() { echo "[otp] $*"; }

run_java() {
  java $JAVA_OPTS -cp @/app/jib-classpath-file @/app/jib-main-class-file "$DATA_DIR/" "$@"
}

serve_graph() {
  # exec so the background job PID is the java PID (the watcher kills it to restart)
  exec java $JAVA_OPTS -cp @/app/jib-classpath-file @/app/jib-main-class-file "$DATA_DIR/" --load --serve
}

needs_transit_build() {
  # Force rebuild if any input is newer than the saved graph.
  if [ ! -f "$GRAPH" ]; then
    return 0
  fi
  if [ "$OSM" -nt "$STREET_GRAPH" ]; then
    return 0
  fi
  for feed in "$DATA_DIR"/feeds/*-gtfs.zip; do
    [ -e "$feed" ] || continue
    if [ "$feed" -nt "$GRAPH" ]; then
      return 0
    fi
  done
  return 1
}

needs_street_build() {
  [ ! -f "$STREET_GRAPH" ] && return 0
  [ "$OSM" -nt "$STREET_GRAPH" ] && return 0
  return 1
}

build_graph() {
  log "Checking input files..."
  [ -f "$OSM" ] || { log "ERROR: $OSM not found. The API must sync it into the shared volume."; return 1; }

  if needs_street_build; then
    log "Building street graph (first build can take a while)..."
    run_java --buildStreet --save
  fi

  log "Building transit graph..."
  run_java --loadStreet --save
}

# Descarga OSM + GTFS si no están presentes (despliegues con volumen vacío,
# p.ej. Coolify). La primera vez tarda: descarga ~100MB y construye el grafo.
download_if_missing() {
  local url="$1" dest="$2"
  if [ -s "$dest" ]; then
    log "skip $dest (already present)"
    return
  fi
  log "downloading $url -> $dest"
  mkdir -p "$(dirname "$dest")"
  curl -fL --retry 3 --connect-timeout 30 -o "$dest.tmp" "$url" || { log "ERROR: no se pudo descargar $url"; rm -f "$dest.tmp"; return 1; }
  mv "$dest.tmp" "$dest"
}

ensure_data() {
  mkdir -p "$DATA_DIR/feeds"
  download_if_missing "$OSM_URL" "$OSM" || true
  download_if_missing "$BIZKAIBUS_URL" "$DATA_DIR/feeds/bizkaibus-gtfs.zip" || true
  download_if_missing "$BILBOBUS_URL" "$DATA_DIR/feeds/bilbobus-gtfs.zip" || true
  download_if_missing "$KBUS_URL" "$DATA_DIR/feeds/kbus-gtfs.zip" || true
  download_if_missing "$METRO_URL" "$DATA_DIR/feeds/metro-gtfs.zip" || true
}

# Initial build if needed.
ensure_data
if needs_transit_build; then
  log "No valid graph found or inputs changed, building..."
  if ! build_graph; then
    log "Graph build failed. Serving anyway if a graph exists, otherwise exiting."
    if [ ! -f "$GRAPH" ]; then
      exit 1
    fi
  fi
else
  log "Graph is up to date, skipping build."
fi

log "Starting OTP server (port 8080)..."
while true; do
  serve_graph &
  SERVER_PID=$!
  log "OTP server running (pid $SERVER_PID)"

  while true; do
    if [ -f "$TRIGGER" ]; then
      log "Rebuild requested via trigger file."
      rm -f "$TRIGGER"
      kill -TERM "$SERVER_PID" 2>/dev/null || true
      wait "$SERVER_PID" 2>/dev/null || true
      sleep 2
      if build_graph; then
        touch "$DATA_DIR/.rebuild-done"
        log "Rebuild finished, restarting server with the new graph."
      else
        touch "$DATA_DIR/.rebuild-failed"
        log "Rebuild FAILED, restarting server with the previous graph."
      fi
      break
    fi
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then
      wait "$SERVER_PID" 2>/dev/null || true
      log "OTP server exited."
      exit 0
    fi
    sleep 5
  done
done
