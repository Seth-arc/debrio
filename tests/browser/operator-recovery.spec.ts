import { createClient } from "@supabase/supabase-js";
import { expect, test, type BrowserContext } from "@playwright/test";
import {
  collectErrors,
  expectAccessible,
  freshCode,
  ownerWithWorkspace,
} from "../support/browser";
import { SYNTHETIC_PASSWORD } from "../support/local-auth";
import { sql } from "../support/database";
import {
  LOCAL_SUPABASE_URL,
  localSupabaseEnv,
} from "../../scripts/local-supabase";

test.skip(
  !process.env.OPERATOR_AUTH_USER_ID || !process.env.OPERATOR_TEST_EMAIL,
  "requires a disposable operator from scripts/setup-operator-local.mjs"
);

test("operator resets an owner and prior browser access ends", async ({
  browser,
}) => {
  test.skip(
    test.info().project.name !== "chromium",
    "disposable operator is consumed by the first project"
  );
  test.setTimeout(180_000);
  const ownerContext = await browser.newContext();
  const operatorContext = await browser.newContext();
  let demoContext: BrowserContext | null = null;
  const pauseDemo = async () => {
    if (demoContext) await new Promise((resolve) => setTimeout(resolve, 1500));
  };
  try {
    const ownerPage = await ownerContext.newPage();
    let operatorPage = await operatorContext.newPage();
    const ownerErrors = collectErrors(ownerPage);
    let operatorErrors = collectErrors(operatorPage);
    const owner = await ownerWithWorkspace(ownerPage);
    expect((await ownerPage.goto("/operator/mfa-recovery"))?.status()).toBe(
      404
    );
    const admin = createClient(
      LOCAL_SUPABASE_URL,
      localSupabaseEnv.SUPABASE_SERVICE_ROLE_KEY,
      { auth: { persistSession: false, autoRefreshToken: false } }
    );
    const users = await admin.auth.admin.listUsers({ perPage: 1000 });
    expect(users.error).toBeNull();
    const ownerId = users.data.users.find(
      (user) => user.email === owner.email
    )?.id;
    expect(ownerId).toBeTruthy();
    await operatorPage.goto("/sign-in");
    await operatorPage
      .getByLabel("Email")
      .fill(process.env.OPERATOR_TEST_EMAIL!);
    await operatorPage.getByLabel("Password").fill(SYNTHETIC_PASSWORD);
    await operatorPage.getByLabel("Password").press("Enter");
    await expect(
      operatorPage.getByRole("heading", { name: "Set up your authenticator" })
    ).toBeVisible();
    await operatorPage.goto("/operator/mfa-recovery");
    await expect(operatorPage).toHaveURL("/mfa?next=operator");
    await expectAccessible(operatorPage);
    await operatorPage
      .getByRole("button", { name: "Set up authenticator" })
      .click();
    const operatorSecret = (await operatorPage
      .locator(".secret")
      .textContent())!.trim();
    await operatorPage
      .getByLabel("6-digit code")
      .fill(await freshCode(operatorSecret));
    await operatorPage.getByLabel("6-digit code").press("Enter");
    await expect(
      operatorPage.getByRole("heading", { name: "Operator MFA recovery" })
    ).toBeVisible();
    // Record only the synthetic recovery screen, never the enrollment seed.
    if (process.env.OPERATOR_RECOVERY_DEMO === "1") {
      demoContext = await browser.newContext({
        storageState: await operatorContext.storageState(),
        viewport: { width: 1280, height: 900 },
        recordVideo: {
          dir: ".artifacts/P2-01e/videos",
          size: { width: 1280, height: 900 },
        },
      });
      operatorPage = await demoContext.newPage();
      operatorErrors = collectErrors(operatorPage);
    }
    await operatorPage.goto(`/operator/mfa-recovery?target=${ownerId}`);
    await expect(
      operatorPage.getByRole("heading", { name: "Verified account" })
    ).toBeVisible();
    await expect(operatorPage.getByText(owner.email)).toBeVisible();
    await expectAccessible(operatorPage);
    await operatorPage
      .getByLabel("Re-enter the exact Auth user ID")
      .scrollIntoViewIfNeeded();
    await pauseDemo();
    await operatorPage
      .getByLabel("Re-enter the exact Auth user ID")
      .fill("00000000-0000-0000-0000-000000000000");
    await operatorPage
      .getByLabel("Email address that sent the request")
      .fill(owner.email);
    await operatorPage
      .getByLabel("Private verification reference")
      .fill("case_123456");
    // Bypass native required-field validation to reach the server action.
    await operatorPage
      .getByRole("button", { name: "Reset verified authenticators" })
      .evaluate((button) => {
        (button as HTMLButtonElement).form!.noValidate = true;
      });
    await operatorPage
      .getByRole("button", { name: "Reset verified authenticators" })
      .click();
    await expect(operatorPage.locator("p.form-error")).toContainText(
      "identity checks"
    );
    expect(
      (await admin.auth.admin.mfa.listFactors({ userId: ownerId! })).data
        ?.factors
    ).toHaveLength(1);
    await operatorPage.getByRole("checkbox").check();
    await operatorPage
      .getByRole("button", { name: "Reset verified authenticators" })
      .click();
    await expect(operatorPage.locator("p.form-error")).toContainText(
      "Confirm the exact account"
    );
    await pauseDemo();
    await operatorPage
      .getByLabel("Re-enter the exact Auth user ID")
      .fill(ownerId!);
    await operatorPage
      .getByLabel("Email address that sent the request")
      .focus();
    await operatorPage.keyboard.press("Control+A");
    await operatorPage.keyboard.type("wrong@example.test");
    await operatorPage.keyboard.press("Tab");
    await expect(
      operatorPage.getByLabel("Private verification reference")
    ).toBeFocused();
    await operatorPage
      .getByRole("button", { name: "Reset verified authenticators" })
      .click();
    await expect(operatorPage.locator("p.form-error")).toContainText(
      "not eligible"
    );
    await pauseDemo();
    await operatorPage
      .getByLabel("Email address that sent the request")
      .fill(owner.email);
    await operatorPage
      .getByRole("button", { name: "Reset verified authenticators" })
      .click();
    await expect(
      operatorPage.getByRole("status").filter({ hasText: "Factors removed" })
    ).toBeVisible();
    await operatorPage
      .getByRole("status")
      .filter({ hasText: "Factors removed" })
      .scrollIntoViewIfNeeded();
    await pauseDemo();
    const operationId = new URL(operatorPage.url()).searchParams.get(
      "operation"
    );
    expect(operationId).toBeTruthy();
    await expectAccessible(operatorPage);
    await operatorPage.goto(`/operator/mfa-recovery?target=${ownerId}`);
    await expect(
      operatorPage.getByRole("status").filter({ hasText: "Factors removed" })
    ).toBeVisible();
    await operatorPage
      .getByRole("status")
      .filter({ hasText: "Factors removed" })
      .scrollIntoViewIfNeeded();
    await operatorPage
      .getByRole("button", { name: "Mark owner notified" })
      .click();
    await expect(
      operatorPage.getByText("Owner notification recorded.")
    ).toBeVisible();
    await pauseDemo();
    await ownerPage.goto("/workspace");
    await expect(
      ownerPage.getByRole("heading", { name: "Synthetic Practice" })
    ).not.toBeVisible();
    await ownerPage.goto("/sign-in");
    await ownerPage.getByLabel("Email").fill(owner.email);
    await ownerPage.getByLabel("Password").fill(SYNTHETIC_PASSWORD);
    await ownerPage.getByLabel("Password").press("Enter");
    await expect(
      ownerPage.getByRole("heading", { name: "Set up your authenticator" })
    ).toBeVisible();
    await ownerPage.goto("/workspace");
    await expect(ownerPage).toHaveURL(/\/mfa/);
    await expectAccessible(ownerPage);
    await ownerPage
      .getByRole("button", { name: "Set up authenticator" })
      .click();
    const newSecret = (await ownerPage
      .locator(".secret")
      .textContent())!.trim();
    await ownerPage.getByLabel("6-digit code").fill(await freshCode(newSecret));
    await ownerPage.getByLabel("6-digit code").press("Enter");
    await expect(
      ownerPage.getByRole("heading", { name: "Synthetic Practice" })
    ).toBeVisible();
    sql(`delete from public.workspaces where owner_id='${ownerId}'`);
    await operatorPage.goto(`/operator/mfa-recovery?target=${ownerId}`);
    await expect(
      operatorPage.getByRole("heading", { name: "Recovery target" })
    ).toBeVisible();
    await expect(
      operatorPage.getByText(operationId!, { exact: true })
    ).toBeVisible();
    await expect(
      operatorPage
        .getByRole("alert")
        .filter({ hasText: "Keep this operation for manual review" })
    ).toBeVisible();
    await operatorPage
      .getByRole("alert")
      .filter({ hasText: "Keep this operation for manual review" })
      .scrollIntoViewIfNeeded();
    await pauseDemo();
    await expect(
      operatorPage.getByRole("status").filter({ hasText: "Factors removed" })
    ).toBeVisible();
    expect(ownerErrors).toEqual([
      "Failed to load resource: the server responded with a status of 404 (Not Found)",
    ]);
    expect(operatorErrors).toEqual([]);
  } finally {
    await demoContext?.close();
    await ownerContext.close();
    await operatorContext.close();
  }
});
