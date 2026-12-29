import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

let cachedSofficeAvailable: boolean | null = null;

export async function isLocalSofficeAvailable(): Promise<boolean> {
  if (cachedSofficeAvailable !== null) return cachedSofficeAvailable;
  try {
    await execFileAsync("soffice", ["--version"], { timeout: 5_000 });
    cachedSofficeAvailable = true;
  } catch {
    cachedSofficeAvailable = false;
  }
  return cachedSofficeAvailable;
}

export async function isCollaboraAvailable(officeUrl: string): Promise<boolean> {
  if (!officeUrl) return false;
  try {
    const res = await fetch(`${officeUrl.replace(/\/+$/, "")}/hosting/discovery`, {
      signal: AbortSignal.timeout(2_500),
    });
    if (!res.ok) return false;
    const text = await res.text();
    return text.includes("<wopi-discovery");
  } catch {
    return false;
  }
}

async function convertViaCollabora(
  officeUrl: string,
  buffer: Buffer,
  inputName: string,
  targetFormat: "pdf" | "fodt"
): Promise<Buffer | null> {
  if (!officeUrl) return null;
  try {
    const form = new FormData();
    form.append("data", new Blob([new Uint8Array(buffer)]), inputName);
    const res = await fetch(`${officeUrl.replace(/\/+$/, "")}/cool/convert-to/${targetFormat}`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) return null;
    const out = Buffer.from(await res.arrayBuffer());
    if (targetFormat === "pdf" && !out.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
      return null;
    }
    return out;
  } catch {
    return null;
  }
}

async function convertViaSoffice(
  buffer: Buffer,
  inputName: string,
  targetFormat: "pdf" | "fodt"
): Promise<Buffer> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "fauxtograph-lo-"));
  try {
    const safeName = path.basename(inputName).replace(/[^a-zA-Z0-9._-]/g, "_") || "document.fodt";
    const inputPath = path.join(tmpDir, safeName);
    await fs.writeFile(inputPath, buffer);

    const convertArg = targetFormat === "fodt" ? "fodt:OpenDocument Text Flat XML" : "pdf";
    await execFileAsync(
      "soffice",
      [
        `-env:UserInstallation=file://${path.join(tmpDir, "profile")}`,
        "--headless",
        "--norestore",
        "--convert-to",
        convertArg,
        "--outdir",
        tmpDir,
        inputPath,
      ],
      { timeout: 60_000 }
    );

    const stem = path.basename(safeName, path.extname(safeName));
    const expectedOut = path.join(tmpDir, `${stem}.${targetFormat}`);
    const out = await fs.readFile(expectedOut);
    if (targetFormat === "pdf" && !out.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
      throw new Error("LibreOffice produced invalid PDF output");
    }
    return out;
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Renders a Flat OpenDocument (.fodt) string into a PDF buffer.
 * Uses Collabora Online when running (for 100% layout parity with the browser editor),
 * and automatically falls back to local headless LibreOffice (`soffice`).
 */
export async function renderFodtToPdf(fodtXml: string, officeUrl: string): Promise<Buffer> {
  const buf = Buffer.from(fodtXml, "utf8");
  const viaCollabora = await convertViaCollabora(officeUrl, buf, "document.fodt", "pdf");
  if (viaCollabora) return viaCollabora;

  if (await isLocalSofficeAvailable()) {
    return convertViaSoffice(buf, "document.fodt", "pdf");
  }
  throw new Error(
    "Document conversion unavailable: neither Collabora Online nor local LibreOffice (soffice) is reachable."
  );
}

/**
 * Converts an uploaded editable document (.docx, .odt, .rtf, .txt, .html) to Flat OpenDocument (.fodt).
 */
export async function convertUploadToFodt(
  buffer: Buffer,
  fileName: string,
  officeUrl: string
): Promise<string> {
  const viaCollabora = await convertViaCollabora(officeUrl, buffer, fileName, "fodt");
  if (viaCollabora && viaCollabora.toString("utf8").includes("<office:document")) {
    return viaCollabora.toString("utf8");
  }

  if (await isLocalSofficeAvailable()) {
    const out = await convertViaSoffice(buffer, fileName, "fodt");
    return out.toString("utf8");
  }
  throw new Error(
    "Cannot convert uploaded document to FODT: neither Collabora Online nor local LibreOffice (soffice) is available."
  );
}
