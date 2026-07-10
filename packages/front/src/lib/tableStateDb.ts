import Dexie, { type Table } from 'dexie';
import type { Filter } from '../types/table';

// ─── Schema ───────────────────────────────────────────────────────────────────

interface TableState {
    /** Matches the `tableId` prop on GenericTable — used as primary key. */
    tableId: string;
    filters: Filter[];
    search: string;
    updatedAt: number; // timestamp ms
}

// ─── Database definition ──────────────────────────────────────────────────────

class TableStateDatabase extends Dexie {
    tableStates!: Table<TableState, string>;

    constructor() {
        super('levelcast-table-state');
        this.version(1).stores({
            // Only `tableId` needs to be indexed (it's the primary key)
            tableStates: 'tableId',
        });
    }
}

export const tableStateDb = new TableStateDatabase();

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Persist filters (and optionally search) for a given table.
 * Silently swallows errors so the UI never breaks due to storage issues.
 */
export async function saveTableState(
    tableId: string,
    filters: Filter[],
    search = '',
): Promise<void> {
    try {
        await tableStateDb.tableStates.put({
            tableId,
            filters,
            search,
            updatedAt: Date.now(),
        });
    } catch (e) {
        console.warn('[tableStateDb] saveTableState failed', e);
    }
}

/**
 * Load persisted state for a table.
 * Returns `null` if nothing is stored yet.
 */
export async function loadTableState(tableId: string): Promise<TableState | null> {
    try {
        return (await tableStateDb.tableStates.get(tableId)) ?? null;
    } catch (e) {
        console.warn('[tableStateDb] loadTableState failed', e);
        return null;
    }
}

/**
 * Clear all persisted state for a table (e.g. when the user resets filters).
 */
export async function clearTableState(tableId: string): Promise<void> {
    try {
        await tableStateDb.tableStates.delete(tableId);
    } catch (e) {
        console.warn('[tableStateDb] clearTableState failed', e);
    }
}
