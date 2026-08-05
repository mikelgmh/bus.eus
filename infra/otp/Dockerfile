# El grafo de infra/otp/data se construyó y verifica contra la imagen `latest`.
# Si se reconstruye el grafo con otra versión, actualizar este tag (debe coincidir).
FROM opentripplanner/opentripplanner:latest

# curl lo usa entrypoint.sh para auto-descargar OSM + feeds en despliegues
# con el volumen vacío (p.ej. Coolify). En local ya está todo en ./data.
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY build-config.json /var/opentripplanner/build-config.json
COPY router-config.json /var/opentripplanner/router-config.json
COPY entrypoint.sh /entrypoint.sh

RUN chmod +x /entrypoint.sh && mkdir -p /var/opentripplanner/feeds

# OSM + GTFS feeds and the built graphs live in a persistent volume mounted at
# /var/opentripplanner. The API syncs osm.pbf and feeds/*-gtfs.zip into that
# volume and touches /var/opentripplanner/.rebuild to trigger a rebuild.
EXPOSE 8080
ENTRYPOINT ["/entrypoint.sh"]
