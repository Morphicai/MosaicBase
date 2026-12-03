import {
    NotificationConnection, NotificationConfigField, NotificationDriver, NotificationDriverDescriptor,
} from "./notification-driver";

export const NOTIFICATION_DRIVERS = Symbol("NOTIFICATION_DRIVERS");
const driverKeyPattern = /^[a-z][a-z0-9-]{1,47}$/;
const fieldKeyPattern = /^[a-z][a-zA-Z0-9]{0,47}$/;

export class InvalidNotificationConfiguration extends Error {
    constructor(readonly field?: string) {
        super(field ? `Invalid notification configuration field: ${field}` : "Invalid notification configuration");
    }
}

/** Registered code controls field declarations; callers can only supply declared values. */
export class NotificationDriverRegistry {
    private readonly drivers = new Map<string, NotificationDriver>();

    constructor(drivers: readonly NotificationDriver[] = []) {
        for (const driver of drivers) {
            const { key, channel, templateMode, fields } = driver.descriptor;
            if (!driverKeyPattern.test(key) || this.drivers.has(key)) throw new Error(`Invalid or duplicate notification driver: ${key}`);
            if (channel === "email" && templateMode !== "rendered") throw new Error(`Unsupported notification template mode: ${key}`);
            const declared = new Set<string>();
            for (const { key: name } of fields) {
                if (!fieldKeyPattern.test(name) || declared.has(name)) throw new Error(`Invalid notification field: ${key}.${name}`);
                declared.add(name);
            }
            this.drivers.set(key, driver);
        }
    }

    get(key: string): NotificationDriver {
        const driver = this.drivers.get(key);
        if (!driver) throw new Error("Unknown notification driver");
        return driver;
    }

    list(): (NotificationDriverDescriptor & { connectionCheck: boolean; signedReceipt: boolean; statusQuery: boolean })[] {
        return [...this.drivers.values()].map(driver => ({
            ...driver.descriptor,
            connectionCheck: Boolean(driver.check),
            signedReceipt: Boolean(driver.verifyReceipt),
            statusQuery: Boolean(driver.queryReceipt),
        }));
    }

    configure(key: string, settings: unknown, credentials: unknown): NotificationConnection {
        const driver = this.get(key);
        const connection: NotificationConnection = {
            settings: this.parseSettings(key, settings),
            credentials: parse(fieldsOf(driver, true), credentials) as Record<string, string>,
        };
        try {
            driver.validate?.(connection);
        } catch {
            // A custom validator can throw provider data; only return platform-safe errors.
            throw new InvalidNotificationConfiguration();
        }
        return connection;
    }

    parseSettings(key: string, settings: unknown) {
        return parse(fieldsOf(this.get(key), false), settings);
    }
}

function fieldsOf(driver: NotificationDriver, secret: boolean) {
    return driver.descriptor.fields.filter(field => (field.type === "secret") === secret);
}

function parse(fields: readonly NotificationConfigField[], input: unknown): Record<string, string | number | boolean> {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new InvalidNotificationConfiguration();
    const source = input as Record<string, unknown>;
    const byKey = new Map(fields.map(field => [field.key, field]));
    const entries: [string, string | number | boolean][] = [];
    for (const [key, value] of Object.entries(source)) {
        const field = byKey.get(key);
        if (!field) throw new InvalidNotificationConfiguration();
        const valid = matches(field, value);
        if (!valid) throw new InvalidNotificationConfiguration(key);
        entries.push([key, value as string | number | boolean]);
    }
    for (const field of fields) {
        if (field.required && !Object.prototype.hasOwnProperty.call(source, field.key)) throw new InvalidNotificationConfiguration(field.key);
    }
    return Object.fromEntries(entries);
}

function matches(field: NotificationConfigField, value: unknown): boolean {
    switch (field.type) {
        case "boolean": return typeof value === "boolean";
        case "integer":
            return typeof value === "number" && Number.isSafeInteger(value) &&
                (field.min === undefined || value >= field.min) && (field.max === undefined || value <= field.max);
        case "text": return typeof value === "string" && value.trim().length > 0 && value.length <= 2048;
        case "secret": return typeof value === "string" && value.length > 0 && value.length <= 8192;
        case "select": return typeof value === "string" && field.choices.includes(value);
    }
}
