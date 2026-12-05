import { currentHost, hasFreshCode, type SignedInHost } from "./supabase";
import { RECOVERY_UUID } from "./operator-recovery";

export type OperatorAccess =
  | { state: "ready"; host: SignedInHost }
  | { state: "signed-out" | "denied" | "aal1" | "stale-code" | "unavailable" };

export async function currentOperator(): Promise<OperatorAccess> {
  const configured = process.env.OPERATOR_AUTH_USER_ID;
  if (!configured || !RECOVERY_UUID.test(configured))
    return { state: "unavailable" };
  const host = await currentHost();
  if (host.state === "signed-out") return { state: "signed-out" };
  if (host.state !== "aal1" && host.state !== "aal2")
    return { state: "unavailable" };
  if (host.user.id !== configured) return { state: "denied" };
  if (host.state === "aal1") return { state: "aal1" };
  const live = await host.supabase.rpc("current_session_has_mfa");
  if (live.error || live.data !== true) return { state: "unavailable" };
  if (!hasFreshCode(host.codeVerifiedAt)) return { state: "stale-code" };
  return { state: "ready", host };
}
