import { CtbUrbanProvider, cleanLineDescription, hashStopCode } from "../ctb-urban";

export const sopelbusProvider = new CtbUrbanProvider({
    id: "sopelbus",
    name: "Sopelbus",
    color: "#E0B600",
    url: "sopelbus.eus",
    gtfsZipUrl: "https://ctb-gtfs.s3.eu-south-2.amazonaws.com/sopelbus.zip",
    siriVehiclePositionsUrl: "https://ctb-siri.s3.eu-south-2.amazonaws.com/sopelbus-vehicle-positions.xml",
    siriAlertsUrl: "https://ctb-siri.s3.eu-south-2.amazonaws.com/sopelbus-service-alerts.xml",
    resolveLine: (route) => {
        const short = route.route_short_name || route.route_id;
        const longName = cleanLineDescription(route.route_long_name);
        return {
            code: `sopelbus:${short}`,
            description: longName && /Línea\s+\d/.test(longName)
                ? longName
                : `Línea ${short}`,
        };
    },
    resolveStop: (stop, taken) => hashStopCode("sopelbus", stop, taken),
});
