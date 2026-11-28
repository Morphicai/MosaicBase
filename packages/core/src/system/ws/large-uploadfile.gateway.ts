import { ForbiddenException } from "@nestjs/common";
import { OnGatewayInit, SubscribeMessage, WebSocketGateway, ConnectedSocket, MessageBody } from "@nestjs/websockets";
import { Namespace, Socket } from "socket.io";
import { matches } from "@mosaic-base/permission";
import { UserService } from "../user/user.service";
import { PermService } from "../perm/perm.service";
import { ChunkUploadService } from "../oss/chunk-upload.service";
import { WSUploadfileDto, WSFileMergeDto } from "./dtos/large-uploadfile.dto";

@WebSocketGateway({
    namespace: "/ws",
    transports: ["websocket"],
    maxHttpBufferSize: 10 * 1024 * 1024 + 65536,
    destroyUpgrade: false,
    allowRequest: (request, done) => done(null, request.url?.split("?", 1)[0] === "/socket.io/"),
})
export class LargeUploadfileGateway implements OnGatewayInit {
    constructor(
        private readonly users: UserService,
        private readonly permissions: PermService,
        private readonly chunks: ChunkUploadService,
    ) {}

    private async authorize(client: Socket): Promise<string> {
        const token = client.handshake.auth?.token;
        if (typeof token !== "string" || token.length > 8192) throw new ForbiddenException("Upload authorization rejected");
        const identity = await this.users.verifyToken(token);
        if (!identity?.id || identity.mosaicEmbed || identity.purpose !== "normal") throw new ForbiddenException("Upload authorization rejected");
        const actor = await this.users.findOneById(String(identity.id));
        if (!actor?.id) throw new ForbiddenException("Upload authorization rejected");
        const codes = await this.permissions.findUserPermissionCodes(String(actor.id), actor.type);
        if (!codes.some(code => matches(code, "platform:file:write"))) throw new ForbiddenException("Upload authorization rejected");
        return String(actor.id);
    }

    afterInit(server: Namespace) {
        server.use((client, next) => {
            this.authorize(client).then(() => next(), () => next(new Error("Upload authorization rejected")));
        });
    }

    @SubscribeMessage("file/upload")
    async fileUpload(@MessageBody() input: WSUploadfileDto, @ConnectedSocket() client: Socket) {
        const hash = typeof input?.hash === "string" && /^[a-f0-9]{32,64}$/.test(input.hash) ? input.hash : "";
        try {
            const owner = await this.authorize(client);
            this.chunks.upload(owner, input);
            client.emit("file/uploaded", { success: true, data: { hash } });
        } catch {
            client.emit("file/uploaded", { success: false, data: { hash }, msg: "Upload rejected; check identity, permission and file limits" });
        }
    }

    @SubscribeMessage("file/merge")
    async fileMerge(@MessageBody() input: WSFileMergeDto, @ConnectedSocket() client: Socket) {
        const hash = typeof input?.hash === "string" && /^[a-f0-9]{32,64}$/.test(input.hash) ? input.hash : "";
        try {
            const owner = await this.authorize(client);
            await this.chunks.merge(owner, input);
            client.emit("file/success", { success: true, data: { hash }, private: true });
        } catch {
            client.emit("file/success", { success: false, data: { hash }, msg: "Merge rejected; check identity, permission and complete chunks" });
        }
    }
}
