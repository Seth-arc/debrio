// Disposable loopback scanner only. Never read hosted credentials or file bytes.
import { connect } from "node:net";
import { scanFileBytes } from "../lib/resource-file.ts";

try {
  const version = await new Promise((resolve, reject) => {
    const socket = connect({ host: "127.0.0.1", port: 39326 });
    let response = "";
    const timer = setTimeout(() => socket.destroy(Error("timeout")), 5000);
    socket.on("connect", () => socket.write("zVERSION\0"));
    socket.on("data", (data) => {
      response += data.toString("utf8");
      if (response.length > 512) socket.destroy(Error("response_limit"));
    });
    socket.on("error", reject);
    socket.on("close", () => clearTimeout(timer));
    socket.on("end", () => resolve(response.replace(/\u0000+$/u, "").trim()));
  });
  console.log(JSON.stringify({ checkedAt: new Date().toISOString(), version }));
  // Reuse the application's 24-hour freshness and exact clean-verdict checks.
  const receipt = await scanFileBytes(
    new TextEncoder().encode("Synthetic scanner readiness check\n"),
    "127.0.0.1",
    39326
  );
  console.log(JSON.stringify({ status: "ready", ...receipt }));
} catch {
  console.error(
    "Scanner unavailable: inspect the loaded VERSION above and updater logs. " +
      "A healthy container or successful update does not prove definitions are within 24 hours."
  );
  process.exitCode = 1;
}
