import { CtbUrbanProvider, cleanLineDescription, hashStopCode } from "../ctb-urban";

export const lejoanbusaProvider = new CtbUrbanProvider({
    id: "lejoanbusa",
    name: "Leioan Busa",
    color: "#249E6D",
    url: "lejoanbusa.eus",
    gtfsZipUrl: "https://ctb-gtfs.s3.eu-south-2.amazonaws.com/lejoanbusa.zip",
    siriVehiclePositionsUrl: "https://ctb-siri.s3.eu-south-2.amazonaws.com/lejoanbusa-vehicle-positions.xml",
    siriAlertsUrl: "https://ctb-siri.s3.eu-south-2.amazonaws.com/lejoanbusa-service-alerts.xml",
    resolveLine: (route) => ({
        code: `lejoanbusa:${route.route_short_name || route.route_id}`,
        description: cleanLineDescription(route.route_long_name) || `Leioan Busa ${route.route_short_name || route.route_id}`,
    }),
    resolveStop: (stop, taken) => hashStopCode("lejoanbusa", stop, taken),
});
