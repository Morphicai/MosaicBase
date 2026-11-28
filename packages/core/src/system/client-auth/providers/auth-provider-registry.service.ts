import { BadRequestException, Injectable, Logger } from "@nestjs/common";
import { AuthProviderDriver, assertProviderDriver } from "@mosaic-base/auth-provider-contract";
import { configuredNpmDriverKeys, isAuthDriverKey } from "../auth-control.constants";
import { configuredAuthMf } from '../auth-mf.config';

@Injectable()
export class AuthProviderRegistry {
    private readonly logger = new Logger(AuthProviderRegistry.name);
    private readonly drivers = new Map<string, AuthProviderDriver>();

    register(driver: AuthProviderDriver): void {
        assertProviderDriver(driver);
        if (!isAuthDriverKey(driver.driverKey)) throw new Error(`Auth Provider driver is not allowlisted: ${driver.driverKey}`);
        if (this.drivers.has(driver.driverKey)) throw new Error(`Auth Provider driver is registered twice: ${driver.driverKey}`);
        this.drivers.set(driver.driverKey, driver);
    }

    get(driverKey: string): AuthProviderDriver {
        const driver = this.drivers.get(driverKey);
        if (!driver) throw new BadRequestException(`Auth Provider driver is not registered: ${driverKey}`);
        return driver;
    }

    has(driverKey: string): boolean {
        return this.drivers.has(driverKey);
    }

    list(): string[] {
        return Array.from(this.drivers.keys()).sort();
    }

    initialize(drivers: AuthProviderDriver[]): void {
        for (const driver of drivers) this.register(driver);
        const missing = [...configuredNpmDriverKeys(), ...configuredAuthMf().map(item => item.driverKey)].filter((key) => !this.drivers.has(key));
        if (missing.length) {
            throw new Error(`Configured Auth Driver is not installed in this deployment: ${missing.join(", ")}`);
        }
        this.logger.log(`已注册 ${this.drivers.size} 个 Auth Provider Driver: ${this.list().join(", ")}`);
    }
}
