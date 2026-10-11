/** Shipped applications eligible for automatic onboarding.
 * Partner, marketing and order are deferred; the current build has no active business subapps.
 * Restore entries only after each business has completed its own acceptance.
 */
export interface BuiltinSubappConfig {
    key: string;
    baseUrl: string;
    /** Gateway 业务域 scope，与该服务自己 manifest 声明的入口配套 */
    scope: string;
    menuTitle: string;
    menuIcon: string;
    permCode: string;
    permCodes: string[];
    gatewayTargets: Record<string, { serviceKey: string; basePath?: string }>;
}

export function builtinSubapps(): BuiltinSubappConfig[] {
    return [];
}
