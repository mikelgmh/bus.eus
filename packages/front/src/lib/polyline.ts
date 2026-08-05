/**
 * Decodifica una polyline codificada de Google (formato usado por OTP en
 * legGeometry.points) a un array de [longitud, latitud].
 */
export function decodePolyline(encoded: string, precision = 1e5): [number, number][] {
    const coords: [number, number][] = [];
    let index = 0;
    let lat = 0;
    let lon = 0;
    const len = encoded.length;

    while (index < len) {
        let result = 0;
        let shift = 0;
        let byte: number;
        do {
            byte = encoded.charCodeAt(index++) - 63;
            result |= (byte & 0x1f) << shift;
            shift += 5;
        } while (byte >= 0x20);
        const deltaLat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
        lat += deltaLat;

        result = 0;
        shift = 0;
        do {
            byte = encoded.charCodeAt(index++) - 63;
            result |= (byte & 0x1f) << shift;
            shift += 5;
        } while (byte >= 0x20);
        const deltaLon = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
        lon += deltaLon;

        coords.push([lon / precision, lat / precision]);
    }
    return coords;
}
