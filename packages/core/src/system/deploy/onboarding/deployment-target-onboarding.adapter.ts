import { Injectable } from "@nestjs/common";
import { projectTargetCapabilities } from "../contract/supplier-contract";
import { DeployTargetService } from "../targets/deploy-target.service";
import { OnboardingAction, OnboardingAdapter, OnboardingAdapterResult, OnboardingError, OnboardingFlowView } from "./onboarding-flow.service";
import { OnboardingFlowEntity } from "./onboarding.entity";
import { RemoteEndpointPolicyError } from "./remote-endpoint-policy";

@Injectable()
export class DeploymentTargetOnboardingAdapter implements Pick<OnboardingAdapter, "execute"> {
    constructor(private readonly targets: DeployTargetService) {}

    async execute(action: OnboardingAction, flow: OnboardingFlowEntity): Promise<OnboardingAdapterResult> {
        try {
            const input = this.targets.onboardingInput(flow);
            switch (action) {
                case "verify":
                    return { capabilities: await this.targets.verifyOnboarding(flow, input) };
                case "configure": {
                    if (!flow.capabilities) throw new OnboardingError("SETUP_STATE_CONFLICT");
                    const capabilities = projectTargetCapabilities(flow.capabilities);
                    if (capabilities.managedCloud && !input.cloudConfirmed)
                        throw new OnboardingError("CLOUD_TARGET_CONFIRMATION_REQUIRED");
                    return { capabilities };
                }
                case "finalize":
                    return { persist: async manager => {
                        const row = await this.targets.finalizeOnboarding(manager, flow, input);
                        return { targetId: String(row.targetId) };
                    } };
                case "probe": {
                    const evidence = await this.targets.probeOnboarding(flow, input);
                    return { persist: async manager => {
                        await this.targets.saveOnboardingProbe(manager, flow, input, evidence);
                        return { capabilities: evidence.capabilities, targetProbedAt: evidence.failure ? null : evidence.at, failure: evidence.failure };
                    } };
                }
                case "enable":
                    return { persist: async manager => {
                        await this.targets.enableOnboarding(manager, flow, input);
                        return {};
                    } };
                default:
                    throw new OnboardingError("SETUP_CAPABILITY_UNSUPPORTED");
            }
        } catch (error) {
            if (error instanceof RemoteEndpointPolicyError) throw new OnboardingError("SETUP_ENDPOINT_BLOCKED");
            throw error;
        }
    }

    async audit(actorId: string, action: OnboardingAction, view: OnboardingFlowView) {
        if (view.resourceType === "target")
            await this.targets.auditOnboarding({ id: actorId }, action, view.flowId, view.targetId, view.state, view.failureCode);
    }
}
