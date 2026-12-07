import { Injectable, Logger } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { OAuthAdapter } from "./oauth.adapter";

@Injectable()
export class OAuthCleanupService {
    private readonly logger = new Logger(OAuthCleanupService.name);
    private running = false;

    constructor(private readonly adapter: OAuthAdapter) {}

    @Interval(60 * 60 * 1000)
    async scheduledCleanup(): Promise<void> {
        await this.cleanupExpired();
    }

    /** Database deletes are idempotent across replicas; this guard prevents local overlap. */
    async cleanupExpired(): Promise<number> {
        if (this.running) return 0;
        this.running = true;
        try {
            const [models, grants] = await Promise.all([
                this.adapter.cleanupExpired(),
                this.adapter.cleanupExpiredGrants(),
            ]);
            const removed = models + grants;
            if (removed > 0) this.logger.log(`Removed ${removed} expired OAuth rows`);
            return removed;
        } catch (error) {
            this.logger.error("OAuth expired-state cleanup failed", error instanceof Error ? error.stack : String(error));
            return 0;
        } finally {
            this.running = false;
        }
    }
}
