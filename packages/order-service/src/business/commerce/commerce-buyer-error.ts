import { HttpException, HttpStatus } from "@nestjs/common";

export class CommerceBuyerError extends HttpException {
    constructor(readonly reason: "quote_changed" | "channel_unavailable" | "subscription_group_occupied"
        | "revision_conflict" | "checkout_expired" | "checkout_unavailable", message: string,
        status: HttpStatus = HttpStatus.CONFLICT) {
        super(message, status);
    }
}
