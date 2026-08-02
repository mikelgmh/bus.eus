<script setup lang="ts">
import { useId, watch, computed } from "vue";
import type { GeoJSONSource, MapGeoJSONFeature, MapMouseEvent } from "maplibre-gl";
import { useMap } from "./composables/use-map";
import { useMapLayer } from "./composables/use-map-layer";

type StopPoint = { code: string; name: string; lat: number; lon: number; company?: string };

const props = withDefaults(defineProps<{
    stops: StopPoint[];
    clusterMaxZoom?: number;
    clusterRadius?: number;
}>(), {
    clusterMaxZoom: 16,
    clusterRadius: 55,
});

const emit = defineEmits<{
    stopClick: [code: string];
}>();

const companyColors: Record<string, string> = { bizkaibus: "#33995F", kbus: "#DC2626", bilbobus: "#2563EB", metro: "#FF2900", renfe: "#D7001E", euskotren: "#1DB446", erandiobusa: "#AC3D3E", etxebarribus: "#48E480", lejoanbusa: "#249E6D", sopelbus: "#E0B600", galdabusa: "#1D3557" };
function stopColor(company?: string): string { return companyColors[company || ""] || "#6B7280"; }

const { map, isLoaded } = useMap();
const id = useId();
const sourceId = `stops-cluster-${id}`;
const clusterLayerId = `stops-clusters-${id}`;
const clusterCountLayerId = `stops-cluster-count-${id}`;
const pointLayerId = `stops-point-${id}`;

const geojson = computed<GeoJSON.FeatureCollection<GeoJSON.Point>>(() => ({
    type: "FeatureCollection",
    features: props.stops.map((s) => ({
        type: "Feature",
        properties: { code: s.code, name: s.name, company: s.company ?? "", color: stopColor(s.company) },
        geometry: { type: "Point", coordinates: [s.lon, s.lat] },
    })),
}));

useMapLayer(map, isLoaded, (m) => {
    m.addSource(sourceId, {
        type: "geojson",
        data: geojson.value,
        cluster: true,
        clusterMaxZoom: props.clusterMaxZoom,
        clusterRadius: props.clusterRadius,
    });

    m.addLayer({
        id: clusterLayerId,
        type: "circle",
        source: sourceId,
        filter: ["has", "point_count"],
        paint: {
            "circle-color": [
                "step",
                ["get", "point_count"],
                "#005bb7",
                10,
                "#083d77",
                50,
                "#0a2540",
            ],
            "circle-radius": [
                "step",
                ["get", "point_count"],
                20,
                10,
                28,
                50,
                36,
            ],
            "circle-stroke-width": 2,
            "circle-stroke-color": "#fff",
            "circle-opacity": 0.9,
        },
    });

    m.addLayer({
        id: clusterCountLayerId,
        type: "symbol",
        source: sourceId,
        filter: ["has", "point_count"],
        layout: {
            "text-field": "{point_count_abbreviated}",
            "text-font": ["Open Sans"],
            "text-size": 12,
        },
        paint: { "text-color": "#fff" },
    });

    m.addLayer({
        id: pointLayerId,
        type: "circle",
        source: sourceId,
        filter: ["!", ["has", "point_count"]],
        paint: {
            "circle-color": ["get", "color"],
            "circle-radius": 6,
            "circle-stroke-width": 2,
            "circle-stroke-color": "#fff",
        },
    });

    const onClusterClick = async (e: MapMouseEvent & { features?: MapGeoJSONFeature[] }) => {
        const features = m.queryRenderedFeatures(e.point, { layers: [clusterLayerId] });
        const feature = features[0];
        if (!feature) return;
        const clusterId = feature.properties?.cluster_id as number;
        const coordinates = (feature.geometry as GeoJSON.Point).coordinates as [number, number];
        const source = m.getSource(sourceId) as GeoJSONSource;
        const zoom = await source.getClusterExpansionZoom(clusterId);
        m.easeTo({ center: coordinates, zoom });
    };

    const onPointClick = (e: MapMouseEvent & { features?: MapGeoJSONFeature[] }) => {
        const feature = e.features?.[0];
        if (!feature) return;
        const code = feature.properties?.code as string;
        if (code) emit("stopClick", code);
    };

    const setPointer = () => { m.getCanvas().style.cursor = "pointer"; };
    const clearPointer = () => { m.getCanvas().style.cursor = ""; };

    m.on("click", clusterLayerId, onClusterClick);
    m.on("click", pointLayerId, onPointClick);
    m.on("mouseenter", clusterLayerId, setPointer);
    m.on("mouseleave", clusterLayerId, clearPointer);
    m.on("mouseenter", pointLayerId, setPointer);
    m.on("mouseleave", pointLayerId, clearPointer);

    return () => {
        m.off("click", clusterLayerId, onClusterClick);
        m.off("click", pointLayerId, onPointClick);
        m.off("mouseenter", clusterLayerId, setPointer);
        m.off("mouseleave", clusterLayerId, clearPointer);
        m.off("mouseenter", pointLayerId, setPointer);
        m.off("mouseleave", pointLayerId, clearPointer);
        try {
            if (m.getLayer(clusterCountLayerId)) m.removeLayer(clusterCountLayerId);
            if (m.getLayer(pointLayerId)) m.removeLayer(pointLayerId);
            if (m.getLayer(clusterLayerId)) m.removeLayer(clusterLayerId);
            if (m.getSource(sourceId)) m.removeSource(sourceId);
        } catch {
            // already removed by setStyle
        }
    };
});

watch(
    () => props.stops,
    () => {
        const src = map.value?.getSource(sourceId) as GeoJSONSource | undefined;
        if (!src) return;
        src.setData(geojson.value);
    },
    { deep: true },
);
</script>

<template></template>
