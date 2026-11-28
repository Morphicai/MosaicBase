import { ApiProperty } from "@nestjs/swagger";

/** Public own-profile contract; deliberately excludes persistence and credential fields. */
export class CurrentAdminDto {
    @ApiProperty() id: string;
    @ApiProperty() account: string;
    @ApiProperty() fullName: string;
    @ApiProperty() email: string;
    @ApiProperty() phoneNum: string;
    @ApiProperty() avatar: string;
    @ApiProperty() type: number;
    @ApiProperty({ type: [String] }) perms: string[];
}
