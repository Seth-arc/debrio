import { afterEach, describe, expect, test, vi } from "vitest";

vi.mock("../../lib/supabase", () => ({
  currentHost: vi.fn(),
  hasFreshCode: (verifiedAt: number | null) =>
    verifiedAt !== null && Date.now() / 1000 - verifiedAt < 600,
}));

import { currentHost } from "../../lib/supabase";
import { currentOperator } from "../../lib/operator-access";

const operatorId = "11111111-1111-4111-8111-111111111111";
const otherId = "22222222-2222-4222-8222-222222222222";
const host = (state: "aal1" | "aal2", id = operatorId, fresh = true) => ({
  state,
  user: { id },
  codeVerifiedAt: fresh ? Date.now() / 1000 : Date.now() / 1000 - 601,
  supabase: { rpc: vi.fn().mockResolvedValue({ data: true, error: null }) },
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("operator access", () => {
  test("missing binding fails before reading a user session", async () => {
    vi.stubEnv("OPERATOR_AUTH_USER_ID", "");
    expect((await currentOperator()).state).toBe("unavailable");
    expect(currentHost).not.toHaveBeenCalled();
  });

  test("another account, AAL1 and stale code cannot execute", async () => {
    vi.stubEnv("OPERATOR_AUTH_USER_ID", operatorId);
    vi.mocked(currentHost).mockResolvedValueOnce(
      host("aal2", otherId) as never
    );
    expect((await currentOperator()).state).toBe("denied");
    vi.mocked(currentHost).mockResolvedValueOnce(host("aal1") as never);
    expect((await currentOperator()).state).toBe("aal1");
    vi.mocked(currentHost).mockResolvedValueOnce(
      host("aal2", operatorId, false) as never
    );
    expect((await currentOperator()).state).toBe("stale-code");
  });

  test("provider session check must pass for fresh AAL2 operator", async () => {
    vi.stubEnv("OPERATOR_AUTH_USER_ID", operatorId);
    const checked = host("aal2");
    checked.supabase.rpc.mockResolvedValueOnce({ data: false, error: null });
    vi.mocked(currentHost).mockResolvedValueOnce(checked as never);
    expect((await currentOperator()).state).toBe("unavailable");
    vi.mocked(currentHost).mockResolvedValueOnce(host("aal2") as never);
    expect((await currentOperator()).state).toBe("ready");
  });
});
