import Dexie, { type Table } from "dexie";

export interface FavoriteStop {
    code: string;
    name: string;
    lines: string[];
    latitude?: number;
    longitude?: number;
    addedAt: Date;
}

export interface FavoriteLine {
    code: string;
    name: string;
    addedAt: Date;
}

class FavoritesDB extends Dexie {
    stops!: Table<FavoriteStop, string>;
    lines!: Table<FavoriteLine, string>;

    constructor() {
        super("busapp-favorites");
        this.version(1).stores({
            stops: "code, addedAt",
            lines: "code",
        });
        this.version(2).stores({
            stops: "code, addedAt",
            lines: "code, addedAt",
        });
    }
}

const db = new FavoritesDB();

export async function toggleFavoriteStop(stop: { code: string; name?: string; lines?: string[]; coordinates?: { latitude: number; longitude: number } }) {
    const existing = await db.stops.get(stop.code);
    if (existing) {
        await db.stops.delete(stop.code);
        return false;
    }
    await db.stops.put({
        code: stop.code,
        name: stop.name || "Parada " + stop.code,
        lines: stop.lines || [],
        latitude: stop.coordinates?.latitude,
        longitude: stop.coordinates?.longitude,
        addedAt: new Date(),
    });
    return true;
}

export async function isFavoriteStop(code: string): Promise<boolean> {
    return !!(await db.stops.get(code));
}

export async function getAllFavoriteStops(): Promise<FavoriteStop[]> {
    return db.stops.orderBy("addedAt").reverse().toArray();
}

export async function removeFavoriteStop(code: string) {
    await db.stops.delete(code);
}

export async function toggleFavoriteLine(line: { code: string; name?: string }) {
    const existing = await db.lines.get(line.code);
    if (existing) {
        await db.lines.delete(line.code);
        return false;
    }
    await db.lines.put({
        code: line.code,
        name: line.name || line.code,
        addedAt: new Date(),
    });
    return true;
}

export async function isFavoriteLine(code: string): Promise<boolean> {
    return !!(await db.lines.get(code));
}

export async function getAllFavoriteLines(): Promise<FavoriteLine[]> {
    return db.lines.toArray();
}

export async function removeFavoriteLine(code: string) {
    await db.lines.delete(code);
}
