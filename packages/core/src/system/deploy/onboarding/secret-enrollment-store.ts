import { Inject, Injectable } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import { SecretsService } from "../../secrets/secrets.service";

export const SECRET_ENROLLMENT_STORE = Symbol("SECRET_ENROLLMENT_STORE");

export interface SecretEnrollmentWrite {
    secretRef: string;
    value: string;
    caller: string;
    owner: { type: string; id: string };
    transaction?: EntityManager;
}

/** Core-internal write/resolve boundary. No HTTP or MCP handler receives this interface. */
export interface SecretEnrollmentStore {
    store(input: SecretEnrollmentWrite): Promise<{ secretRef: string }>;
    resolve(input: { secretRef: string; caller: string }): Promise<string>;
}

@Injectable()
export class SecretsServiceEnrollmentStore implements SecretEnrollmentStore {
    constructor(@Inject(SecretsService) private readonly secrets: SecretsService) {}

    async store(input: SecretEnrollmentWrite): Promise<{ secretRef: string }> {
        await this.secrets.writeInternal(input.secretRef, "default", input.value, input.caller, input.transaction, input.owner);
        return { secretRef: input.secretRef };
    }

    resolve(input: { secretRef: string; caller: string }): Promise<string> {
        return this.secrets.resolve(input.secretRef, "default", input.caller);
    }
}
