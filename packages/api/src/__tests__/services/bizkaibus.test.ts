import { describe, it, expect, beforeEach, mock, afterEach } from "bun:test";

const linesXml = `<?xml version="1.0"?>
<LINEAK-LINEAS>
  <LINEA-LINEA>
    <KODEA-CODIGO>A3136</KODEA-CODIGO>
    <DESKRIPZIOA-DESCRIPCION>Bilbao - Galdakao</DESKRIPZIOA-DESCRIPCION>
    <OPERADOREAREN_IZENA-NOMBRE_OPERADOR>Bizkaibus</OPERADOREAREN_IZENA-NOMBRE_OPERADOR>
    <TARIFAK-TARIFA>T01</TARIFAK-TARIFA>
    <LINEA_MOTA_EU-TIPO_LINEA_EU>Interurbano</LINEA_MOTA_EU-TIPO_LINEA_EU>
    <LINEA_MOTA_CAS-TIPO_LINEA_CAS>Interurbano</LINEA_MOTA_CAS-TIPO_LINEA_CAS>
  </LINEA-LINEA>
</LINEAK-LINEAS>`;

const vehicleXml = `<?xml version="1.0"?>
<Siri>
  <ServiceDelivery>
    <VehicleMonitoringDelivery>
      <VehicleActivity>
        <RecordedAtTime>2026-06-17T12:00:00Z</RecordedAtTime>
        <MonitoredVehicleJourney>
          <VehicleRef>BUS001</VehicleRef>
          <VehicleJourneyRef>trp_A3136_001</VehicleJourneyRef>
          <VehicleLocation>
            <Longitude>-2.93</Longitude>
            <Latitude>43.26</Latitude>
          </VehicleLocation>
          <MonitoredCall>
            <StopPointRef>STOP01</StopPointRef>
          </MonitoredCall>
        </MonitoredVehicleJourney>
      </VehicleActivity>
    </VehicleMonitoringDelivery>
  </ServiceDelivery>
</Siri>`;

const emptyXml = `<?xml version="1.0"?><root></root>`;

describe("bizkaibus", () => {
    let originalFetch: typeof fetch;

    beforeEach(() => {
        originalFetch = globalThis.fetch;
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
    });

    it("fetchLines parses XML correctly", async () => {
        globalThis.fetch = mock(() =>
            Promise.resolve(new Response(linesXml, { headers: { "Content-Type": "text/xml" } }))
        );
        const { fetchLines } = await import("../../services/bizkaibus");
        const result = await fetchLines();
        expect(result).toHaveLength(1);
        expect(result[0].code).toBe("A3136");
        expect(result[0].description).toBe("Bilbao - Galdakao");
        expect(result[0].operator).toBe("Bizkaibus");
        expect(result[0].fareCode).toBe("T01");
        expect(result[0].typeEs).toBe("Interurbano");
    });

    it("fetchLines returns empty array on fetch failure", async () => {
        globalThis.fetch = mock(() => Promise.resolve(new Response("", { status: 500 })));
        const { fetchLines } = await import("../../services/bizkaibus");
        const result = await fetchLines();
        expect(result).toEqual([]);
    });

    it("fetchLines returns empty on non-XML response", async () => {
        globalThis.fetch = mock(() => Promise.resolve(new Response("not xml")));
        const { fetchLines } = await import("../../services/bizkaibus");
        const result = await fetchLines();
        expect(result).toEqual([]);
    });

    it("fetchVehiclePositions parses SIRI XML", async () => {
        globalThis.fetch = mock(() =>
            Promise.resolve(new Response(vehicleXml, { headers: { "Content-Type": "text/xml" } }))
        );
        const { fetchVehiclePositions } = await import("../../services/bizkaibus");
        const result = await fetchVehiclePositions();
        expect(result).toHaveLength(1);
        expect(result[0].vehicleRef).toBe("BUS001");
        expect(result[0].lineCode).toBe("A3136");
        expect(String(result[0].latitude)).toBe("43.26");
        expect(String(result[0].longitude)).toBe("-2.93");
        expect(result[0].stopPointRef).toBe("STOP01");
    });

    it("fetchVehiclePositions returns empty on fetch failure", async () => {
        globalThis.fetch = mock(() => Promise.reject(new Error("Network error")));
        const { fetchVehiclePositions } = await import("../../services/bizkaibus");
        const result = await fetchVehiclePositions();
        expect(result).toEqual([]);
    });

    it("fetchServiceAlerts returns empty on empty XML", async () => {
        globalThis.fetch = mock(() =>
            Promise.resolve(new Response(emptyXml, { headers: { "Content-Type": "text/xml" } }))
        );
        const { fetchServiceAlerts } = await import("../../services/bizkaibus");
        const result = await fetchServiceAlerts();
        expect(result).toEqual([]);
    });

    it("fetchTripUpdates returns empty on empty XML", async () => {
        globalThis.fetch = mock(() =>
            Promise.resolve(new Response(emptyXml, { headers: { "Content-Type": "text/xml" } }))
        );
        const { fetchTripUpdates } = await import("../../services/bizkaibus");
        const result = await fetchTripUpdates();
        expect(result).toEqual([]);
    });

    it("fetchStops returns empty on null data", async () => {
        globalThis.fetch = mock(() =>
            Promise.resolve(new Response("{}", { headers: { "Content-Type": "text/xml" } }))
        );
        const { fetchStops } = await import("../../services/bizkaibus");
        const result = await fetchStops();
        expect(result).toEqual([]);
    });
});
