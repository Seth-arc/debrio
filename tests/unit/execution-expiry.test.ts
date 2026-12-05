import { afterEach, expect, test, vi } from "vitest";
import { POST } from "../../app/api/execution/expire/route";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ rpc }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  rpc.mockReset();
});

test("scheduled expiry is disabled without server configuration", async () => {
  vi.stubEnv("EXECUTION_DISPATCH_SECRET", "");
  const response = await POST(
    new Request("http://localhost/api/execution/expire", { method: "POST" })
  );
  expect(response.status).toBe(503);
});

test("a missing or wrong scheduler secret never reaches the database", async () => {
  vi.stubEnv(
    "EXECUTION_DISPATCH_SECRET",
    "synthetic-dispatch-secret-long-enough-0001"
  );
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "unused-synthetic-key");
  vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:1");
  for (const authorization of [
    "",
    "Bearer wrong",
    "Bearer synthetic-dispatch-secret-long-enough-0002",
  ]) {
    expect(
      (
        await POST(
          new Request("http://localhost/api/execution/expire", {
            method: "POST",
            headers: { authorization },
          })
        )
      ).status
    ).toBe(401);
  }
  expect(rpc).not.toHaveBeenCalled();
});

test("a failed audit purge reports partial success after execution expiry", async () => {
  vi.stubEnv(
    "EXECUTION_DISPATCH_SECRET",
    "synthetic-dispatch-secret-long-enough-0001"
  );
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "unused-synthetic-key");
  vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:1");
  rpc.mockResolvedValueOnce({ data: 3, error: null }).mockResolvedValueOnce({
    data: null,
    error: { message: "synthetic fault" },
  });

  const response = await POST(
    new Request("http://localhost/api/execution/expire", {
      method: "POST",
      headers: {
        authorization: "Bearer synthetic-dispatch-secret-long-enough-0001",
      },
    })
  );
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({
    expired: 3,
    error: "recovery_audit_unavailable",
  });
  expect(rpc.mock.calls.map(([method]) => method)).toEqual([
    "expire_executions",
    "purge_operator_mfa_recoveries",
  ]);
});
