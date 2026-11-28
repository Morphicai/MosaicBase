import { Inject, Injectable, Logger, Optional } from "@nestjs/common";

export const DEPLOY_HEALTH_EVENT_SINK = Symbol("DEPLOY_HEALTH_EVENT_SINK");

export type DeployHealthEvent = { targetId: string; observedAt: string } & (
    | { type: "target.unreachable" }
    | { type: "deployment.projection-timeout"; deploymentId: string }
);

/** A future notification module can consume these events without controlling health state. */
export interface DeployHealthEventSink {
    publish(event: DeployHealthEvent): Promise<void>;
}

@Injectable()
export class DeployHealthEvents {
    private readonly logger = new Logger(DeployHealthEvents.name);

    constructor(@Optional() @Inject(DEPLOY_HEALTH_EVENT_SINK) private readonly sink?: DeployHealthEventSink) {}

    publish(event: DeployHealthEvent): void {
        const sink = this.sink;
        if (!sink) return;
        void Promise.resolve().then(() => sink.publish(event)).catch(() => {
            this.logger.warn(`Could not publish ${event.type} for deployment target ${event.targetId}`);
        });
    }
}
