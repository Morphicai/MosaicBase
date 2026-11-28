import { createHash } from "node:crypto";

export const DEPLOYMENT_IDENTITY_ENV = "MOSAIC_DEPLOYMENT_IDENTITY";
export const digestDeploymentIdentity = (value: string) => createHash("sha256").update(value).digest("hex");
