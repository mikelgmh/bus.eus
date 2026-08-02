import type { TransportProvider } from "./types";
import { bizkaibusProvider } from "./bizkaibus/index";
import { bilbobusProvider } from "./bilbobus/index";
import { kbusProvider } from "./kbus/index";
import { metroProvider } from "./metro/index";
import { renfeProvider } from "./renfe/index";
import { euskotrenProvider } from "./euskotren/index";
import { erandiobusaProvider } from "./erandiobusa/index";
import { etxebarribusProvider } from "./etxebarribus/index";
import { lejoanbusaProvider } from "./lejoanbusa/index";
import { sopelbusProvider } from "./sopelbus/index";
import { galdabusaProvider } from "./galdabusa/index";

const providers = new Map<string, TransportProvider>();
providers.set(bizkaibusProvider.id, bizkaibusProvider);
providers.set(bilbobusProvider.id, bilbobusProvider);
providers.set(kbusProvider.id, kbusProvider);
providers.set(metroProvider.id, metroProvider);
providers.set(renfeProvider.id, renfeProvider);
providers.set(euskotrenProvider.id, euskotrenProvider);
providers.set(erandiobusaProvider.id, erandiobusaProvider);
providers.set(etxebarribusProvider.id, etxebarribusProvider);
providers.set(lejoanbusaProvider.id, lejoanbusaProvider);
providers.set(sopelbusProvider.id, sopelbusProvider);
providers.set(galdabusaProvider.id, galdabusaProvider);

export function getProvider(id: string): TransportProvider | undefined {
    return providers.get(id);
}

export function getAllProviders(): TransportProvider[] {
    return Array.from(providers.values());
}

export function registerProvider(provider: TransportProvider): void {
    providers.set(provider.id, provider);
}
