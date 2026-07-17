import type { TransportProvider } from "./types";
import { bizkaibusProvider } from "./bizkaibus/index";
import { bilbobusProvider } from "./bilbobus/index";
import { kbusProvider } from "./kbus/index";
import { metroProvider } from "./metro/index";

const providers = new Map<string, TransportProvider>();
providers.set(bizkaibusProvider.id, bizkaibusProvider);
providers.set(bilbobusProvider.id, bilbobusProvider);
providers.set(kbusProvider.id, kbusProvider);
providers.set(metroProvider.id, metroProvider);

export function getProvider(id: string): TransportProvider | undefined {
    return providers.get(id);
}

export function getAllProviders(): TransportProvider[] {
    return Array.from(providers.values());
}

export function registerProvider(provider: TransportProvider): void {
    providers.set(provider.id, provider);
}
