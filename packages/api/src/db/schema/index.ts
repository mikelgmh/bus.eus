import {
    pgTable,
    varchar,
    integer,
    timestamp,
    text,
    decimal,
    boolean,
    primaryKey,
} from "drizzle-orm/pg-core";

export const operators = pgTable("operators", {
    code: varchar("code", { length: 255 }).primaryKey(),
    name: varchar("name", { length: 255 }).notNull(),
    company: varchar("company", { length: 20 }).notNull().default("bizkaibus"),
});

export const lines = pgTable("lines", {
    code: varchar("code", { length: 20 }).primaryKey(),
    customCode: varchar("custom_code", { length: 20 }),
    description: text("description").notNull(),
    customDescription: text("custom_description"),
    operatorCode: varchar("operator_code", { length: 255 }).references(() => operators.code),
    fareCode: varchar("fare_code", { length: 20 }),
    typeEu: varchar("type_eu", { length: 50 }),
    typeEs: varchar("type_es", { length: 50 }),
    company: varchar("company", { length: 20 }).notNull().default("bizkaibus"),
    updatedAt: timestamp("updated_at").defaultNow(),
});

export const municipalities = pgTable("municipalities", {
    code: varchar("code", { length: 20 }).primaryKey(),
    provinceCode: varchar("province_code", { length: 10 }),
    provinceName: varchar("province_name", { length: 100 }),
    name: varchar("name", { length: 255 }).notNull(),
});

export const fareZones = pgTable("fare_zones", {
    code: varchar("code", { length: 10 }).primaryKey(),
    municipalityCode: varchar("municipality_code", { length: 20 }).references(() => municipalities.code),
});

export const fares = pgTable("fares", {
    code: varchar("code", { length: 10 }).primaryKey(),
    descriptionEu: text("description_eu"),
    descriptionEs: text("description_es"),
});

export const farePrices = pgTable("fare_prices", {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    fareCode: varchar("fare_code", { length: 10 }).references(() => fares.code),
    zoneOrigin: varchar("zone_origin", { length: 10 }),
    zoneDestiny: varchar("zone_destiny", { length: 10 }),
    ticket: varchar("ticket", { length: 20 }),
    creditrans: varchar("creditrans", { length: 20 }),
    jubilados: varchar("jubilados", { length: 20 }),
});

export const stopFares = pgTable("stop_fares", {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    fareCode: varchar("fare_code", { length: 10 }).references(() => fares.code),
    stopOriginCode: varchar("stop_origin_code", { length: 20 }),
    stopOriginName: varchar("stop_origin_name", { length: 255 }),
    municipalityOrigin: varchar("municipality_origin", { length: 255 }),
    stopDestinyCode: varchar("stop_destiny_code", { length: 20 }),
    stopDestinyName: varchar("stop_destiny_name", { length: 255 }),
    municipalityDestiny: varchar("municipality_destiny", { length: 255 }),
    ticket: varchar("ticket", { length: 20 }),
    creditrans: varchar("creditrans", { length: 20 }),
    jubilados: varchar("jubilados", { length: 20 }),
});

export const stops = pgTable("stops", {
    code: varchar("code", { length: 20 }).primaryKey(),
    name: text("name").notNull(),
    customName: text("custom_name"),
    municipality: varchar("municipality", { length: 255 }),
    longitude: decimal("longitude", { precision: 10, scale: 7 }),
    latitude: decimal("latitude", { precision: 10, scale: 7 }),
    customLongitude: decimal("custom_longitude", { precision: 10, scale: 7 }),
    customLatitude: decimal("custom_latitude", { precision: 10, scale: 7 }),
    company: varchar("company", { length: 20 }).notNull().default("bizkaibus"),
    updatedAt: timestamp("updated_at").defaultNow(),
});

export const lineStops = pgTable("line_stops", {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    lineCode: varchar("line_code", { length: 20 }).references(() => lines.code),
    stopCode: varchar("stop_code", { length: 20 }).references(() => stops.code),
    orderIndex: integer("order_index").notNull(),
    direction: varchar("direction", { length: 10 }),
});

export const schedules = pgTable("schedules", {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    lineCode: varchar("line_code", { length: 20 }).references(() => lines.code),
    season: text("season"),
    periodFrom: varchar("period_from", { length: 20 }),
    periodUntil: varchar("period_until", { length: 20 }),
    departureEu: text("departure_eu"),
    departureEs: text("departure_es"),
    returnEu: text("return_eu"),
    returnEs: text("return_es"),
    updatedAt: timestamp("updated_at").defaultNow(),
});

export const notices = pgTable("notices", {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    title: text("title").notNull(),
    message: text("message").notNull(),
    type: varchar("type", { length: 10 }).notNull().default("info"),
    active: boolean("active").notNull().default(true),
    startDate: timestamp("start_date").notNull(),
    endDate: timestamp("end_date"),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
});

export const vehiclePositions = pgTable("vehicle_positions", {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    vehicleRef: varchar("vehicle_ref", { length: 20 }).notNull(),
    lineCode: varchar("line_code", { length: 20 }),
    journeyRef: text("journey_ref"),
    longitude: decimal("longitude", { precision: 10, scale: 7 }).notNull(),
    latitude: decimal("latitude", { precision: 10, scale: 7 }).notNull(),
    stopPointRef: varchar("stop_point_ref", { length: 20 }),
    company: varchar("company", { length: 20 }).notNull().default("bizkaibus"),
    recordedAt: timestamp("recorded_at").notNull(),
    createdAt: timestamp("created_at").defaultNow(),
});

export const syncHistory = pgTable("sync_history", {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    providerId: varchar("provider_id", { length: 50 }).notNull(),
    service: varchar("service", { length: 50 }).notNull(),
    status: varchar("status", { length: 20 }).notNull(),
    message: text("message"),
    createdAt: timestamp("created_at").defaultNow(),
});

export const pushSubscriptions = pgTable("push_subscriptions", {
    endpoint: text("endpoint").primaryKey(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    deviceId: varchar("device_id", { length: 64 }),
    createdAt: timestamp("created_at").defaultNow(),
});

export const arrivalAlerts = pgTable("arrival_alerts", {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    deviceId: varchar("device_id", { length: 64 }).notNull(),
    stopCode: varchar("stop_code", { length: 20 }).notNull(),
    company: varchar("company", { length: 20 }),
    line: varchar("line", { length: 20 }).notNull(),
    destination: varchar("destination", { length: 255 }),
    minutes: integer("minutes").notNull().default(5),
    lastTriggeredAt: timestamp("last_triggered_at"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at").defaultNow(),
});
