import { CtbUrbanProvider, cleanLineDescription, hashStopCode } from "../ctb-urban";

export const etxebarribusProvider = new CtbUrbanProvider({
    id: "etxebarribus",
    name: "Etxebarri Bus",
    color: "#48E480",
    url: "etxebarri.eus",
    gtfsZipUrl: "https://ctb-gtfs.s3.eu-south-2.amazonaws.com/etxebarribus.zip",
    siriVehiclePositionsUrl: "https://ctb-siri.s3.eu-south-2.amazonaws.com/etxebarribus-vehicle-positions.xml",
    siriAlertsUrl: "https://ctb-siri.s3.eu-south-2.amazonaws.com/etxebarribus-service-alerts.xml",
    resolveLine: (route) => ({
        code: `etxebarribus:${route.route_short_name || route.route_id}`,
        description: cleanLineDescription(route.route_long_name) || `Etxebarri Bus ${route.route_short_name || route.route_id}`,
    }),
    resolveStop: (stop, taken) => hashStopCode("etxebarribus", stop, taken),
});
