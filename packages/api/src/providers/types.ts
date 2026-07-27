export interface ProviderLine {
    code: string;
    description: string;
    operator: string;
    type?: string;
    company: string;
}

export interface ProviderStop {
    code: string;
    name: string;
    municipality?: string | null;
    latitude?: string | null;
    longitude?: string | null;
    company: string;
}

export interface ProviderVehiclePosition {
    vehicleRef: string;
    lineCode: string;
    journeyRef: string;
    longitude: string;
    latitude: string;
    stopPointRef: string | null;
    recordedAt: string;
    company: string;
}

export interface ProviderAlert {
    startTime: string;
    endTime: string;
    summaryEs: string;
    summaryEu: string;
    descriptionEs: string;
    descriptionEu: string;
    affectedLines: string[];
    company: string;
}

export interface ProviderTripUpdate {
    vehicleRef: string;
    lineCode: string;
    journeyRef: string;
    delayMinutes: number;
    stopPointRef: string;
    order: string;
    recordedAt: string;
    company: string;
}

export interface ProviderStopTime {
    minutes: number[];
    destiny: string;
    line: string;
}

export interface TransportProvider {
    id: string;
    name: string;
    color?: string;
    url?: string;
    syncLines(): Promise<void>;
    syncStops(): Promise<void>;
    syncVehiclePositions(): Promise<void>;
    syncAlerts(): Promise<void>;
    syncTripUpdates(): Promise<void>;
    fetchStopTimes(stopCode: string): Promise<ProviderStopTime[]>;
}
