import { redirect } from "next/navigation";
import { DEFAULT_MESSAGING_SECTION, messagingHref } from "@/lib/messaging-navigation";

export default function MessagingPage() {
  redirect(messagingHref(DEFAULT_MESSAGING_SECTION));
}
