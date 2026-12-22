import { HttpException, HttpStatus } from "@nestjs/common";

export class CommerceBuyerError extends HttpException {
    constructor(readonly reason: "quote_changed" | "channel_unavailable" | "subscription_group_occupied", message: string,
        status: HttpStatus = HttpStatus.CONFLICT) {
        super(message, status);
    }
}
