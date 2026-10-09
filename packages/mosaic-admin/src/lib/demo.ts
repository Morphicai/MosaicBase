/** 无登录体验模式判定（PRP-01.1）。 */
import { cookies } from "next/headers";
import type { AdminSelf } from "./contracts";

export async function demoMode(): Promise<boolean> {
  return (await cookies()).get("mosaic_admin_demo")?.value === "1";
}

export const demoUser: AdminSelf = {
  id: "0", account: "demo", fullName: "预览超管", email: "", phoneNum: "", avatar: "", type: 0,
  perms: ["*"],
};
