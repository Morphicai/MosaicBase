import { useEffect, useRef } from "react";
import { getLoginChallenge } from "../../../apis/user";

export default function LoginChallenge({ account, onProof }) {
  const container = useRef(null);
  useEffect(() => {
    let cancelled = false;
    let widget;
    async function mount() {
      await import("altcha");
      if (cancelled || !container.current) return;
      widget = document.createElement("altcha-widget");
      widget.addEventListener("statechange", event => onProof(event.detail.state === "verified" ? event.detail.payload || "" : ""));
      container.current.append(widget);
      await Promise.resolve();
      if (cancelled) return;
      await widget.configure({ challenge: "/login/challenge", humanInteractionSignature: false,
        fetch: async () => {
          const result = await getLoginChallenge(account);
          if (!result.success) throw new Error("Challenge unavailable");
          return Response.json(result.data);
        },
      });
      if (!cancelled) await widget.verify();
    }
    void mount().catch(() => { if (!cancelled) container.current.textContent = "Verification unavailable. Please try again."; });
    return () => { cancelled = true; widget?.remove(); };
  }, [account, onProof]);
  return <div ref={container} />;
}
