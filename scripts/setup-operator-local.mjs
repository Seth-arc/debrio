// Disposable operator for P2-01e browser proof. Never use a hosted project.
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";
import { LOCAL_SUPABASE_URL, localSupabaseEnv } from "./local-supabase.ts";

const email = `operator-${randomUUID()}@example.test`;
const admin = createClient(
  LOCAL_SUPABASE_URL,
  localSupabaseEnv.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } }
);
const { data, error } = await admin.auth.admin.createUser({
  email,
  password: "correct horse battery 42",
  email_confirm: true,
});
if (error || !data.user) throw new Error("Disposable operator setup failed");
const fixture = { id: data.user.id, email };
await mkdir(".artifacts/P2-01e", { recursive: true });
await writeFile(
  ".artifacts/P2-01e/operator-fixture.json",
  JSON.stringify(fixture) + "\n"
);
console.log(`Disposable operator ready: ${fixture.id}`);
