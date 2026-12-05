import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, test } from "vitest";
import {
  inspectRecoveryTarget,
  readRecovery,
  runOperatorRecovery,
} from "../../lib/operator-recovery";
import {
  LOCAL_SUPABASE_URL,
  localSupabaseEnv,
} from "../../scripts/local-supabase";
import { client, confirmedHost, ownerWithMfa } from "../support/hosts";
import { sql } from "../support/database";

const service = (fault?: "before" | "after") =>
  createClient(LOCAL_SUPABASE_URL, localSupabaseEnv.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const factorDelete =
          init?.method === "DELETE" &&
          /\/admin\/users\/[^/]+\/factors\/[^/]+/.test(String(input));
        if (factorDelete && fault === "before") throw new Error("test outage");
        const reply = await fetch(input, init);
        if (factorDelete && fault === "after")
          throw new Error("test lost reply");
        return reply;
      },
    },
  });

async function fixture() {
  const operator = await ownerWithMfa();
  const owner = await ownerWithMfa();
  expect(
    (await owner.host.from("workspaces").insert({ name: "Synthetic owner" }))
      .error
  ).toBeNull();
  const { data } = await owner.host.auth.getSession();
  const oldToken = data.session!.access_token;
  const oldRefreshToken = data.session!.refresh_token;
  const operationId = randomUUID();
  const input = {
    operationId,
    operatorId: operator.userId,
    targetId: owner.userId,
    requestEmail: owner.email,
    verificationReference: "case_123456",
  };
  return { input, oldToken, oldRefreshToken, owner };
}

describe(
  "operator MFA recovery against disposable Auth and RLS",
  { timeout: 60_000 },
  () => {
    test("deletes verified factors, ends sessions and denies an unexpired old JWT", async () => {
      const { input, oldToken, oldRefreshToken, owner } = await fixture();
      const admin = service();
      expect(
        (await client(oldToken).from("workspaces").select("id")).data
      ).toHaveLength(1);
      expect(await runOperatorRecovery(admin, input)).toBe("complete");
      expect(
        await readRecovery(admin, input.operationId, input.operatorId)
      ).toMatchObject({
        state: "complete",
        target_id: owner.userId,
        verification_reference: "case_123456",
        identity_attested_at: expect.any(String),
      });
      expect(
        (await inspectRecoveryTarget(admin, owner.userId))?.verifiedFactorIds
      ).toEqual([]);
      expect(
        (await client(oldToken).from("workspaces").select("id")).data
      ).toEqual([]);
      expect(
        (
          await client(oldToken)
            .from("workspaces")
            .insert({ name: "Old token write" })
        ).error
      ).not.toBeNull();
      expect(
        (await client().auth.refreshSession({ refresh_token: oldRefreshToken }))
          .error
      ).not.toBeNull();
      const signedIn = await client().auth.signInWithPassword({
        email: owner.email,
        password: "correct horse battery 42",
      });
      expect(signedIn.error).toBeNull();
      expect((await signedIn.data.session)!.access_token).toBeTruthy();
      expect(
        (
          await client(signedIn.data.session!.access_token)
            .from("workspaces")
            .select("id")
        ).data
      ).toEqual([]);
      expect(await runOperatorRecovery(admin, input)).toBe("complete");
      expect(
        await readRecovery(admin, input.operationId, input.operatorId)
      ).toMatchObject({ state: "complete" });
    });

    test("refuses absent owner, non-owner, wrong email and changed operation payload", async () => {
      const { input } = await fixture();
      const admin = service();
      const nonOwner = await confirmedHost();
      expect(
        await runOperatorRecovery(admin, {
          ...input,
          targetId: nonOwner.userId,
          requestEmail: nonOwner.email,
        })
      ).toBe("not_eligible");
      expect(
        await runOperatorRecovery(admin, { ...input, targetId: randomUUID() })
      ).toBe("not_eligible");
      expect(
        await runOperatorRecovery(admin, {
          ...input,
          requestEmail: "wrong@example.test",
        })
      ).toBe("not_eligible");
      expect(await runOperatorRecovery(admin, input)).toBe("complete");
      expect(
        await runOperatorRecovery(admin, {
          ...input,
          verificationReference: "case_changed",
        })
      ).toBe("conflict");
      expect(
        await readRecovery(admin, input.operationId, randomUUID())
      ).toBeNull();
      const anon = client();
      expect(
        (
          await anon.rpc("read_operator_mfa_recovery", {
            p_operation: input.operationId,
            p_operator: input.operatorId,
          })
        ).error
      ).not.toBeNull();
      expect(
        (await anon.from("operator_mfa_recoveries").select("operation_id"))
          .error
      ).not.toBeNull();
      expect(
        (
          await anon.rpc("revoke_operator_mfa_sessions", {
            p_target: input.targetId,
          })
        ).error
      ).not.toBeNull();
    });

    test("a failed provider write stays uncertain, then reconciles the same intent", async () => {
      const { input } = await fixture();
      expect(await runOperatorRecovery(service("before"), input)).toBe(
        "uncertain"
      );
      expect(
        await readRecovery(service(), input.operationId, input.operatorId)
      ).toMatchObject({ state: "uncertain" });
      expect(await runOperatorRecovery(service(), input)).toBe("complete");
    });

    test("a lost success response is resolved from provider state without a second deletion", async () => {
      const { input } = await fixture();
      expect(await runOperatorRecovery(service("after"), input)).toBe(
        "complete"
      );
      expect(
        await readRecovery(service(), input.operationId, input.operatorId)
      ).toMatchObject({ state: "complete" });
    });

    test("concurrent duplicate submissions share one durable operation", async () => {
      const { input } = await fixture();
      const results = await Promise.all([
        runOperatorRecovery(service(), input),
        runOperatorRecovery(service(), input),
      ]);
      expect(results).toContain("complete");
      expect(
        results.every((result) => result === "complete" || result === "busy")
      ).toBe(true);
      expect(
        await readRecovery(service(), input.operationId, input.operatorId)
      ).toMatchObject({ state: "complete" });
    });

    test("only the scheduler can purge security receipts after 90 days", async () => {
      const { input } = await fixture();
      const admin = service();
      expect(await runOperatorRecovery(admin, input)).toBe("complete");
      expect(
        (await client().rpc("purge_operator_mfa_recoveries")).error
      ).not.toBeNull();
      expect((await admin.rpc("purge_operator_mfa_recoveries")).data).toBe(0);
      sql(
        `update public.operator_mfa_recoveries set created_at=clock_timestamp()-interval '91 days' where operation_id='${input.operationId}'`
      );
      expect((await admin.rpc("purge_operator_mfa_recoveries")).data).toBe(1);
      expect(
        await readRecovery(admin, input.operationId, input.operatorId)
      ).toBeNull();
    });
  }
);
