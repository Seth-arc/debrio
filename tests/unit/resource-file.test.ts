import { createServer } from "node:net";
import { expect, test, vi } from "vitest";
import {
  FileValidationError,
  fileSha256,
  scanFileBytes,
  validateFileBytes,
} from "../../lib/resource-file";

const bytes = (text: string) => new TextEncoder().encode(text);

test("TXT acceptance checks bytes, UTF-8, controls, name and exact size", async () => {
  const valid = bytes("Synthetic private handout\n");
  expect(await validateFileBytes(valid, "handout.txt", "text/plain")).toEqual({
    sha256: fileSha256(valid),
    size: valid.length,
    mime: "text/plain",
    name: "handout.txt",
  });
  for (const [file, name, mime] of [
    [bytes(""), "x.txt", "text/plain"],
    [new Uint8Array([0xc3, 0x28]), "x.txt", "text/plain"],
    [bytes("bad\u0000"), "x.txt", "text/plain"],
    [bytes("<html>"), "x.html", "text/plain"],
    [bytes("<html>script</html>"), "x.txt", "text/plain"],
    [bytes("%PDF-1.4\nsynthetic"), "x.txt", "text/plain"],
    [bytes("x"), "../x.txt", "text/plain"],
    [bytes("x"), "report\u202efdp.txt", "text/plain"],
    [bytes("x"), "x.txt", "application/pdf"],
  ] as const)
    await expect(validateFileBytes(file, name, mime)).rejects.toBeInstanceOf(
      FileValidationError
    );
  await expect(
    validateFileBytes(new Uint8Array(10485761), "x.txt", "text/plain")
  ).rejects.toBeInstanceOf(FileValidationError);
});

test("PDF policy refuses malformed and active-form payloads", async () => {
  for (const payload of [
    "%PDF-1.4\n%%EOF\nZIP",
    "%PDF-1.4\n/JavaScript\n%%EOF",
    "%PDF-1.4\n/AcroForm\n%%EOF",
    "MZ%PDF-1.4\n%%EOF",
  ])
    await expect(
      validateFileBytes(bytes(payload), "handout.pdf", "application/pdf")
    ).rejects.toBeInstanceOf(FileValidationError);
});

test("a minimal well-formed passive PDF is accepted", async () => {
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>",
    "<< /Length 0 >>\nstream\n\nendstream",
  ];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 5\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("")}trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  await expect(
    validateFileBytes(bytes(pdf), "passive.pdf", "application/pdf")
  ).resolves.toMatchObject({ mime: "application/pdf" });
});

test("PDF inspection accepts the page work boundary and refuses the next page", async () => {
  const manyPagePdf = (count: number) => {
    let pdf = "%PDF-1.4\n";
    const offsets = [0];
    const pages = Array.from({ length: count }, (_, index) => index + 3);
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      `<< /Type /Pages /Kids [${pages.map((id) => `${id} 0 R`).join(" ")}] /Count ${count} >>`,
      ...pages.map(
        () =>
          `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents ${count + 3} 0 R >>`
      ),
      "<< /Length 0 >>\nstream\n\nendstream",
    ];
    for (const [index, object] of objects.entries()) {
      offsets.push(Buffer.byteLength(pdf));
      pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    }
    const xref = Buffer.byteLength(pdf);
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
      .slice(1)
      .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
      .join(
        ""
      )}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return bytes(pdf);
  };
  await expect(
    validateFileBytes(manyPagePdf(2000), "2000.pdf", "application/pdf")
  ).resolves.toMatchObject({ mime: "application/pdf" });
  await expect(
    validateFileBytes(manyPagePdf(2001), "2001.pdf", "application/pdf")
  ).rejects.toMatchObject({ code: "invalid_file" });
}, 45000);

test("scanner fails closed without a configured reachable engine", async () => {
  await expect(
    scanFileBytes(bytes("synthetic"), undefined)
  ).rejects.toMatchObject({
    code: "scan_unavailable",
  });
  await expect(
    scanFileBytes(bytes("synthetic"), "127.0.0.1", 1)
  ).rejects.toMatchObject({ code: "scan_unavailable" });
});

test("scanner enforces the loaded definition age before sending file bytes", async () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  let version = "";
  let scans = 0;
  const server = createServer((socket) => {
    socket.once("data", (data) => {
      if (data.toString().startsWith("zVERSION\0")) socket.end(`${version}\0`);
      else {
        scans++;
        socket.end("stream: OK\0");
      }
    });
  });
  try {
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve)
    );
    const address = server.address();
    if (!address || typeof address === "string") throw Error("missing port");
    for (const age of [0, 24 * 60 * 60 * 1000]) {
      const date = new Date(now - age).toUTCString().replace("GMT", "").trim();
      version = `ClamAV 1.5.5/28198/${date}`;
      await expect(
        scanFileBytes(bytes("synthetic"), "127.0.0.1", address.port)
      ).resolves.toMatchObject({
        signaturesAt: new Date(now - age).toISOString(),
      });
    }
    expect(scans).toBe(2);
    for (const date of [
      new Date(now - 24 * 60 * 60 * 1000 - 1000).toUTCString(),
      new Date(now + 1000).toUTCString(),
      "invalid date",
    ]) {
      version = `ClamAV 1.5.5/28198/${date.replace("GMT", "").trim()}`;
      await expect(
        scanFileBytes(bytes("synthetic"), "127.0.0.1", address.port)
      ).rejects.toMatchObject({ code: "scan_unavailable" });
    }
    expect(scans).toBe(2);
  } finally {
    clock.mockRestore();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
