import { createHash } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const RECOVERY_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
export const RECOVERY_REFERENCE = /^[A-Za-z0-9_-]{6,80}$/u;

type Workspace = { id: string; name: string; created_at: string };
export type RecoveryTarget = {
  id: string;
  email: string;
  workspaces: Workspace[];
  verifiedFactorIds: string[];
};
type RecoveryAccount = Pick<
  RecoveryTarget,
  "id" | "email" | "verifiedFactorIds"
>;
export type RecoveryRecord = {
  operation_id: string;
  operator_id: string;
  target_id: string;
  verification_reference: string;
  request_email: string;
  request_digest: string;
  original_factor_ids: string[];
  identity_attested_at: string;
  state: "pending" | "uncertain" | "complete";
  created_at: string;
  completed_at: string | null;
  notice_sent_at: string | null;
};
export type RecoveryResult =
  | "complete"
  | "busy"
  | "uncertain"
  | "not_eligible"
  | "conflict"
  | "unavailable";

// Each provider call is bounded to 15 seconds. A claim removes at most two
// original factors; further factors require reconciliation of the same intent.
export function operatorService(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const timeout = AbortSignal.timeout(15_000);
        const signal = init?.signal
          ? AbortSignal.any([init.signal, timeout])
          : timeout;
        return fetch(input, { ...init, signal });
      },
    },
  });
}

export async function inspectRecoveryTarget(
  service: SupabaseClient,
  targetId: string
): Promise<RecoveryTarget | null> {
  if (!RECOVERY_UUID.test(targetId)) return null;
  const [account, owned, factorList] = await Promise.all([
    service.auth.admin.getUserById(targetId),
    service
      .from("workspaces")
      .select("id,name,created_at")
      .eq("owner_id", targetId)
      .limit(2),
    service.auth.admin.mfa.listFactors({ userId: targetId }),
  ]);
  if (account.error?.status === 404) return null;
  if (account.error || owned.error || factorList.error)
    throw new Error("recovery_lookup_unavailable");
  const user = account.data.user;
  if (
    !user?.email ||
    !user.email_confirmed_at ||
    !owned.data ||
    owned.data.length === 0
  )
    return null;
  return {
    id: targetId,
    email: user.email,
    workspaces: owned.data,
    verifiedFactorIds: factorList.data.factors
      .filter(
        (factor) =>
          factor.status === "verified" && factor.factor_type === "totp"
      )
      .map((factor) => factor.id),
  };
}

async function inspectRecoveryAccount(
  service: SupabaseClient,
  targetId: string
): Promise<RecoveryAccount | null> {
  const [account, factorList] = await Promise.all([
    service.auth.admin.getUserById(targetId),
    service.auth.admin.mfa.listFactors({ userId: targetId }),
  ]);
  if (account.error?.status === 404) return null;
  if (account.error || factorList.error)
    throw new Error("recovery_lookup_unavailable");
  const user = account.data.user;
  if (!user?.email || !user.email_confirmed_at) return null;
  return {
    id: targetId,
    email: user.email,
    verifiedFactorIds: factorList.data.factors
      .filter(
        (factor) =>
          factor.status === "verified" && factor.factor_type === "totp"
      )
      .map((factor) => factor.id),
  };
}

export async function readRecovery(
  service: SupabaseClient,
  operationId: string,
  operatorId: string
): Promise<RecoveryRecord | null> {
  if (!RECOVERY_UUID.test(operationId)) return null;
  const { data, error } = await service.rpc("read_operator_mfa_recovery", {
    p_operation: operationId,
    p_operator: operatorId,
  });
  if (error) throw new Error("recovery_read_unavailable");
  return (data as RecoveryRecord | null) ?? null;
}

export async function readLatestRecovery(
  service: SupabaseClient,
  targetId: string,
  operatorId: string
): Promise<RecoveryRecord | null> {
  if (!RECOVERY_UUID.test(targetId)) return null;
  const { data, error } = await service.rpc(
    "read_latest_operator_mfa_recovery",
    {
      p_target: targetId,
      p_operator: operatorId,
    }
  );
  if (error) throw new Error("recovery_read_unavailable");
  return (data as RecoveryRecord | null) ?? null;
}

function digest(
  operatorId: string,
  targetId: string,
  email: string,
  reference: string
) {
  return createHash("sha256")
    .update(
      JSON.stringify([operatorId, targetId, email.toLowerCase(), reference])
    )
    .digest("hex");
}

async function noActiveTargetSessions(
  service: SupabaseClient,
  targetId: string
) {
  const { data, error } = await service.rpc("operator_mfa_session_count", {
    p_target: targetId,
  });
  if (error || typeof data !== "number")
    throw new Error("recovery_sessions_unavailable");
  return data === 0;
}

async function recoveryFinished(service: SupabaseClient, targetId: string) {
  const target = await inspectRecoveryAccount(service, targetId);
  if (!target || target.verifiedFactorIds.length !== 0) return false;
  if (await noActiveTargetSessions(service, targetId)) return true;
  const revoked = await service.rpc("revoke_operator_mfa_sessions", {
    p_target: targetId,
  });
  if (revoked.error) return false;
  return noActiveTargetSessions(service, targetId);
}

export async function runOperatorRecovery(
  service: SupabaseClient,
  input: {
    operationId: string;
    operatorId: string;
    targetId: string;
    requestEmail: string;
    verificationReference: string;
  }
): Promise<RecoveryResult> {
  const { operationId, operatorId, targetId, verificationReference } = input;
  const requestEmail = input.requestEmail.trim().toLowerCase();
  if (
    !RECOVERY_UUID.test(operationId) ||
    !RECOVERY_UUID.test(operatorId) ||
    !RECOVERY_UUID.test(targetId) ||
    operatorId === targetId ||
    !RECOVERY_REFERENCE.test(verificationReference) ||
    requestEmail.length > 320
  )
    return "not_eligible";

  try {
    let existing = await readRecovery(service, operationId, operatorId);
    let target = existing
      ? await inspectRecoveryAccount(service, targetId)
      : await inspectRecoveryTarget(service, targetId);
    // A concurrent reset can remove the final factor between our first intent
    // read and owner lookup. Recover that same persisted intent before refusing.
    if (
      !existing &&
      (!target ||
        target.email.toLowerCase() !== requestEmail ||
        target.verifiedFactorIds.length === 0)
    ) {
      existing = await readRecovery(service, operationId, operatorId);
      if (existing) target = await inspectRecoveryAccount(service, targetId);
    }
    if (
      !target ||
      (!existing &&
        (target.email.toLowerCase() !== requestEmail ||
          target.verifiedFactorIds.length === 0))
    )
      return "not_eligible";
    const requestDigest = digest(
      operatorId,
      targetId,
      requestEmail,
      verificationReference
    );
    const claim = await service.rpc("claim_operator_mfa_recovery", {
      p_operation: operationId,
      p_operator: operatorId,
      p_target: targetId,
      p_reference: verificationReference,
      p_email: requestEmail,
      p_digest: requestDigest,
      p_factor_ids: existing?.original_factor_ids ?? target.verifiedFactorIds,
    });
    if (claim.error)
      return claim.error.code === "23505" ? "conflict" : "unavailable";
    const claimed = claim.data as {
      state: string;
      claim?: string;
      factor_ids?: string[];
    };
    if (claimed.state === "complete") return "complete";
    if (claimed.state === "busy") return "busy";
    if (
      claimed.state !== "claimed" ||
      !claimed.claim ||
      !claimed.factor_ids ||
      claimed.factor_ids.length === 0
    )
      return "unavailable";

    const originalIds = claimed.factor_ids;

    let finished = false;
    try {
      // An uncertain previous call may already have deleted every factor.
      if (!(await recoveryFinished(service, targetId))) {
        const current = await inspectRecoveryTarget(service, targetId);
        if (
          current?.email.toLowerCase() === requestEmail &&
          current.verifiedFactorIds.every((id) => originalIds.includes(id))
        )
          for (const factorId of current.verifiedFactorIds.slice(0, 2)) {
            const removed = await service.auth.admin.mfa.deleteFactor({
              userId: targetId,
              id: factorId,
            });
            // A failed response may follow a successful provider write. Re-read
            // state below rather than claiming success or deleting blindly.
            if (removed.error) break;
          }
        finished = await recoveryFinished(service, targetId);
      } else finished = true;
    } catch {
      finished = false;
    }
    const settled = await service.rpc("finish_operator_mfa_recovery", {
      p_operation: operationId,
      p_claim: claimed.claim,
      p_state: finished ? "complete" : "uncertain",
    });
    if (settled.error) return "uncertain";
    return finished ? "complete" : "uncertain";
  } catch {
    return "unavailable";
  }
}
