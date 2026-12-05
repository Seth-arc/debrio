"use server";

import { redirect } from "next/navigation";
import { currentOperator } from "../../../lib/operator-access";
import {
  inspectRecoveryTarget,
  operatorService,
  readRecovery,
  RECOVERY_REFERENCE,
  RECOVERY_UUID,
  runOperatorRecovery,
} from "../../../lib/operator-recovery";
import type { FormState } from "../../form";

const value = (data: FormData, name: string) => {
  const field = data.get(name);
  return typeof field === "string" ? field.trim() : "";
};

const unavailable =
  "Recovery status is unavailable. Keep this operation ID and try again; do not start a second reset.";

export async function startOperatorRecovery(
  _: FormState,
  data: FormData
): Promise<FormState> {
  const access = await currentOperator();
  if (access.state !== "ready")
    return {
      error:
        "Confirm your operator sign-in and a fresh authenticator code first.",
    };
  const service = operatorService();
  if (!service) return { error: unavailable };
  const targetId = value(data, "target");
  const operationId = value(data, "operation");
  const requestEmail = value(data, "requestEmail");
  const verificationReference = value(data, "verificationReference");
  if (
    !RECOVERY_UUID.test(targetId) ||
    !RECOVERY_UUID.test(operationId) ||
    !RECOVERY_REFERENCE.test(verificationReference) ||
    data.get("attested") !== "yes"
  )
    return {
      error:
        "Confirm the exact account, verification reference and identity checks.",
    };
  const result = await runOperatorRecovery(service, {
    operationId,
    operatorId: access.host.user.id,
    targetId,
    requestEmail,
    verificationReference,
  });
  if (result === "not_eligible")
    return {
      error:
        "This account or recovery request is not eligible. Nothing was reset.",
    };
  if (result === "conflict")
    return {
      error:
        "Another recovery is active or this operation's details changed. Nothing new was reset.",
    };
  if (result === "unavailable")
    return { error: `${unavailable} Operation ID: ${operationId}.` };
  redirect("/operator/mfa-recovery?operation=" + operationId);
}

export async function reconcileOperatorRecovery(
  _: FormState,
  data: FormData
): Promise<FormState> {
  const access = await currentOperator();
  if (access.state !== "ready")
    return {
      error:
        "Confirm your operator sign-in and a fresh authenticator code first.",
    };
  const operationId = value(data, "operation");
  if (!RECOVERY_UUID.test(operationId))
    return { error: "That recovery operation is invalid." };
  const service = operatorService();
  if (!service) return { error: unavailable };
  const record = await readRecovery(
    service,
    operationId,
    access.host.user.id
  ).catch(() => null);
  if (!record) return { error: unavailable };
  const target = await inspectRecoveryTarget(service, record.target_id).catch(
    () => null
  );
  if (!target) return { error: unavailable };
  const result = await runOperatorRecovery(service, {
    operationId,
    operatorId: access.host.user.id,
    targetId: record.target_id,
    requestEmail: target.email,
    verificationReference: record.verification_reference,
  });
  if (result === "not_eligible" || result === "conflict")
    return {
      error:
        "Recovery details changed. Keep this operation for operator review.",
    };
  if (result === "unavailable")
    return { error: `${unavailable} Operation ID: ${operationId}.` };
  redirect("/operator/mfa-recovery?operation=" + operationId);
}

export async function markOwnerNotified(
  _: FormState,
  data: FormData
): Promise<FormState> {
  const access = await currentOperator();
  if (access.state !== "ready")
    return {
      error:
        "Confirm your operator sign-in and a fresh authenticator code first.",
    };
  const operationId = value(data, "operation");
  if (!RECOVERY_UUID.test(operationId))
    return { error: "That recovery operation is invalid." };
  const service = operatorService();
  if (!service) return { error: unavailable };
  const { data: marked, error } = await service.rpc(
    "mark_operator_mfa_notice",
    {
      p_operation: operationId,
      p_operator: access.host.user.id,
    }
  );
  if (error || marked !== true)
    return {
      error:
        "Completion notice could not be recorded. Try again after checking the operation.",
    };
  redirect("/operator/mfa-recovery?operation=" + operationId);
}
