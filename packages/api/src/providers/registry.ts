import type { TransportProvider } from "./types";
import { bizkaibusProvider } from "./bizkaibus/index";

const providers = new Map<string, TransportProvider>();
providers.set(bizkaibusProvider.id, bizkaibusProvider);

export function getProvider(id: string): TransportProvider | undefined {
    return providers.get(id);
}

export function getAllProviders(): TransportProvider[] {
    return Array.from(providers.values());
}

export function registerProvider(provider: TransportProvider): void {
    providers.set(provider.id, provider);
}
