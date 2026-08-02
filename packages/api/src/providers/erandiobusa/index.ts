import { CtbUrbanProvider, cleanLineDescription, hashStopCode } from "../ctb-urban";

export const erandiobusaProvider = new CtbUrbanProvider({
    id: "erandiobusa",
    name: "Erandio Busa",
    color: "#AC3D3E",
    url: "erandiobusa.com",
    gtfsZipUrl: "https://ctb-gtfs.s3.eu-south-2.amazonaws.com/erandiobusa.zip",
    siriVehiclePositionsUrl: "https://ctb-siri.s3.eu-south-2.amazonaws.com/erandiobusa-vehicle-positions.xml",
    siriAlertsUrl: "https://ctb-siri.s3.eu-south-2.amazonaws.com/erandiobusa-service-alerts.xml",
    resolveLine: (route) => ({
        code: `erandiobusa:${route.route_id || route.route_short_name}`,
        description: cleanLineDescription(route.route_long_name) || `Erandio Busa ${route.route_id || route.route_short_name}`,
    }),
    resolveStop: (stop, taken) => hashStopCode("erandiobusa", stop, taken),
});
