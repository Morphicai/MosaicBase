import { AuthProviderSourceService } from "../../auth-provider-source.service";

/** Runtime unit fixtures assume an already checked source; source admission has its own behavioral suite. */
export function fixtureSources(credentials: any): AuthProviderSourceService {
    const actual = new AuthProviderSourceService({ update: async () => undefined } as any, { findOne: async () => null } as any, credentials);
    return {
        resolve: (row: any, options: any = {}) => actual.resolve(row, { ...options, trialOnly: true }),
        recordSuccessfulAuth: async () => undefined,
        describePublicMethod: (row: any, source: any) => actual.describePublicMethod(row, source),
    } as unknown as AuthProviderSourceService;
}
