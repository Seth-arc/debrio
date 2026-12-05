import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { confirmIdentity } from "../../auth/actions";
import { Form } from "../../form";
import { CODE_FIELD } from "../../mfa/enroll";
import { currentOperator } from "../../../lib/operator-access";
import {
  inspectRecoveryTarget,
  operatorService,
  readLatestRecovery,
  readRecovery,
  RECOVERY_UUID,
} from "../../../lib/operator-recovery";
import {
  markOwnerNotified,
  reconcileOperatorRecovery,
  startOperatorRecovery,
} from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Operator recovery · Debrio" };

export default async function OperatorMfaRecovery({
  searchParams,
}: {
  searchParams: Promise<{ target?: string; operation?: string }>;
}) {
  const access = await currentOperator();
  if (access.state === "signed-out") redirect("/sign-in");
  if (access.state === "denied") notFound();
  if (access.state === "aal1") redirect("/mfa?next=operator");
  if (access.state === "stale-code")
    return (
      <main>
        <p className="wordmark">Debrio</p>
        <h1>Confirm operator access</h1>
        <p>
          Enter a new authenticator code before reviewing or resetting an
          account.
        </p>
        <Form
          action={confirmIdentity}
          submit="Confirm code"
          fields={[CODE_FIELD]}
          hidden={{ next: "operator" }}
        />
      </main>
    );
  if (access.state !== "ready")
    return (
      <main>
        <p className="wordmark">Debrio</p>
        <h1>Operator recovery unavailable</h1>
        <p role="status">
          Operator identity or sign-in could not be verified. Try again later.
        </p>
      </main>
    );

  const service = operatorService();
  if (!service)
    return (
      <main>
        <p className="wordmark">Debrio</p>
        <h1>Operator recovery unavailable</h1>
        <p role="status">The recovery service is not configured.</p>
      </main>
    );
  const { target, operation } = await searchParams;
  let owner = null;
  let record = null;
  let lookupFailed = false;
  if (operation && RECOVERY_UUID.test(operation)) {
    try {
      record = await readRecovery(service, operation, access.host.user.id);
      if (record)
        owner = await inspectRecoveryTarget(service, record.target_id);
    } catch {
      lookupFailed = true;
    }
  } else if (target && RECOVERY_UUID.test(target)) {
    try {
      owner = await inspectRecoveryTarget(service, target);
      const latest = await readLatestRecovery(
        service,
        target,
        access.host.user.id
      );
      if (
        latest &&
        (latest.state !== "complete" ||
          !owner ||
          owner.verifiedFactorIds.length === 0)
      )
        record = latest;
    } catch {
      lookupFailed = true;
    }
  }

  return (
    <main>
      <p className="wordmark">Debrio</p>
      <h1>Operator MFA recovery</h1>
      <p>
        Check the request from the account&apos;s verified email and corroborate
        identity out of band before resetting factors.
      </p>
      <form action="/operator/mfa-recovery" method="get">
        <div className="field">
          <label htmlFor="recovery-target">Owner Auth user ID</label>
          <input
            id="recovery-target"
            name="target"
            required
            pattern="[0-9a-fA-F-]{36}"
            defaultValue={target ?? ""}
          />
        </div>
        <button type="submit">Look up owner</button>
      </form>
      <form action="/operator/mfa-recovery" method="get">
        <div className="field">
          <label htmlFor="recovery-operation">
            Existing recovery operation ID
          </label>
          <input
            id="recovery-operation"
            name="operation"
            required
            defaultValue={operation ?? ""}
          />
        </div>
        <button type="submit" className="secondary">
          Reopen operation
        </button>
      </form>
      {lookupFailed && (
        <p role="status">
          Account status could not be checked. Try again later.
        </p>
      )}
      {target && !RECOVERY_UUID.test(target) && (
        <p role="alert">Enter a valid Auth user ID.</p>
      )}
      {operation && !RECOVERY_UUID.test(operation) && (
        <p role="alert">Enter a valid recovery operation ID.</p>
      )}
      {operation &&
        RECOVERY_UUID.test(operation) &&
        !record &&
        !lookupFailed && (
          <p role="status">
            No recovery operation was found for this operator.
          </p>
        )}
      {target &&
        !owner &&
        !record &&
        !lookupFailed &&
        RECOVERY_UUID.test(target) && (
          <p role="status">
            This account is not eligible for operator recovery.
          </p>
        )}
      {(owner || record) && (
        <section aria-labelledby="recovery-owner">
          <h2 id="recovery-owner">
            {owner ? "Verified account" : "Recovery target"}
          </h2>
          {owner ? (
            <>
              <p>
                Auth user ID: <code>{owner.id}</code>
              </p>
              <p>
                Email: <strong>{owner.email}</strong>
              </p>
              <p>
                Workspace:{" "}
                <strong>
                  {owner.workspaces.map((item) => item.name).join(", ")}
                </strong>
              </p>
              <p>Verified authenticators: {owner.verifiedFactorIds.length}</p>
            </>
          ) : (
            <p role="alert">
              Owner details changed or are unavailable. Keep this operation for
              manual review; do not start another reset.
            </p>
          )}
          {record ? (
            <>
              <h2>Recovery operation</h2>
              <p>
                Auth user ID: <code>{record.target_id}</code>
              </p>
              <p>
                Verified request email: <strong>{record.request_email}</strong>
              </p>
              <p>
                Operation ID: <code>{record.operation_id}</code>
              </p>
              <p role="status">
                {record.state === "complete"
                  ? "Factors removed and prior sessions ended."
                  : record.state === "uncertain"
                    ? "Recovery outcome is uncertain. Reconcile this operation."
                    : "Recovery is pending. Recheck this operation before any new request."}
              </p>
              {record.state !== "complete" && (
                <Form
                  action={reconcileOperatorRecovery}
                  submit="Reconcile recovery"
                  fields={[]}
                  hidden={{ operation: record.operation_id }}
                />
              )}
              {record.state === "complete" && !record.notice_sent_at && (
                <>
                  <p>
                    Verify the contact channel again, then tell the owner to
                    sign in with their password and enroll a new authenticator.
                    Send no password or setup key.
                  </p>
                  <Form
                    action={markOwnerNotified}
                    submit="Mark owner notified"
                    fields={[]}
                    hidden={{ operation: record.operation_id }}
                  />
                </>
              )}
              {record.notice_sent_at && <p>Owner notification recorded.</p>}
            </>
          ) : owner &&
            owner.verifiedFactorIds.length > 0 &&
            owner.verifiedFactorIds.length <= 2 ? (
            <>
              <h2>Confirm factor reset</h2>
              <p>
                This ends every active session for this owner. They will need
                their password and a new authenticator to regain access.
              </p>
              <Form
                action={startOperatorRecovery}
                submit="Reset verified authenticators"
                operation={randomUUID()}
                hidden={{ target: owner.id }}
                fields={[
                  {
                    name: "confirmTargetId",
                    label: "Re-enter the exact Auth user ID",
                    maxLength: 36,
                    hint: "Type the ID shown above to confirm this target.",
                  },
                  {
                    name: "requestEmail",
                    label: "Email address that sent the request",
                    type: "email",
                    maxLength: 320,
                  },
                  {
                    name: "verificationReference",
                    label: "Private verification reference",
                    pattern: "(?:[A-Za-z0-9_]|-){6,80}",
                    minLength: 6,
                    maxLength: 80,
                    hint: "Use an opaque case ID. Do not enter messages or personal evidence.",
                  },
                  {
                    name: "attested",
                    label:
                      "I received the request from that verified address and corroborated the owner’s identity out of band.",
                    type: "checkbox",
                    required: true,
                  },
                ]}
              />
            </>
          ) : owner && owner.verifiedFactorIds.length > 2 ? (
            <p role="status">
              This account has more than two verified authenticators. Use manual
              operator review.
            </p>
          ) : (
            <p role="status">
              No verified authenticator remains. Reconcile an existing operation
              instead of starting another reset.
            </p>
          )}
        </section>
      )}
      <p>
        <Link href="/account">Account and sign-in</Link>
      </p>
    </main>
  );
}
