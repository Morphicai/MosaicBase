import "reflect-metadata";
import { DeployController } from "./deploy.controller";

describe("Admin deployment request", () => {
    it("passes the reviewed commit and command ID to the orchestrator", async () => {
        const orchestration = { triggerDeploy: jest.fn().mockResolvedValue({}) };
        const controller = new DeployController({} as never, {} as never, {} as never, orchestration as never, {} as never, {} as never, {} as never);
        const actor = { id: "1" };
        const input = { envName: "default", targetId: "1", manifestDigest: "a".repeat(64), expectedCommitSha: "b".repeat(40),
            clientCommandId: "168b9320-fca4-4b4c-af20-b104af10aa47" };
        await controller.triggerDeploy({ user: actor }, "4", input);
        expect(orchestration.triggerDeploy).toHaveBeenCalledWith(actor, { appId: "4", ...input, confirmVolumesRemoved: undefined });
    });
});
