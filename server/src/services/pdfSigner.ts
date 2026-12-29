import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import {
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFString,
  StandardFonts,
  rgb,
  type PDFFont,
} from "pdf-lib";
import type { SealVerificationResult, SigningProcess, SigneeRecord } from "../types.js";
import { ensureSigningCerts } from "./certs.js";

const INK = rgb(0.1, 0.12, 0.14);
const MUTED = rgb(0.39, 0.45, 0.54);
const ACCENT = rgb(0.18, 0.494, 0.345); // Fauxtograph emerald (#2e7e58)
const TINT = rgb(0.945, 0.976, 0.96);
const LINE = rgb(0.83, 0.87, 0.91);
const GREEN = rgb(0.18, 0.494, 0.345);
const LOGO_PNG_PATH = path.resolve(import.meta.dirname, "../../../assets/logo.png");
const CONTENTS_BYTES = 12_000;
const RANGE_PAD = 9999999999;

const FONT_CANDIDATES: [string, string][] = [
  ["/usr/share/fonts/carlito/Carlito-Regular.ttf", "/usr/share/fonts/carlito/Carlito-Bold.ttf"],
  [
    "/usr/share/fonts/truetype/crosextra/Carlito-Regular.ttf",
    "/usr/share/fonts/truetype/crosextra/Carlito-Bold.ttf",
  ],
  [
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
  ],
  [
    "/usr/share/fonts/liberation/LiberationSans-Regular.ttf",
    "/usr/share/fonts/liberation/LiberationSans-Bold.ttf",
  ],
  [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
  ],
  ["/usr/share/fonts/TTF/DejaVuSans.ttf", "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf"],
];

async function loadFonts(pdf: PDFDocument): Promise<{ font: PDFFont; bold: PDFFont; unicode: boolean }> {
  const envReg = process.env.PDF_FONT_REGULAR;
  const envBold = process.env.PDF_FONT_BOLD;
  const pairs: [string, string][] = [
    ...(envReg && envBold ? [[envReg, envBold] as [string, string]] : []),
    ...FONT_CANDIDATES,
  ];
  for (const [regularPath, boldPath] of pairs) {
    if (fs.existsSync(regularPath) && fs.existsSync(boldPath)) {
      pdf.registerFontkit(fontkit);
      const font = await pdf.embedFont(fs.readFileSync(regularPath), {
        subset: false,
        features: { liga: false },
      });
      const bold = await pdf.embedFont(fs.readFileSync(boldPath), {
        subset: false,
        features: { liga: false },
      });
      return { font, bold, unicode: true };
    }
  }
  return {
    font: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
    unicode: false,
  };
}

function safeText(str: string, unicode: boolean): string {
  if (unicode) return str;
  // Standard Helvetica uses WinAnsi encoding; replace unsupported characters cleanly.
  return str.replace(/[^\x20-\xFF]/g, "?");
}

function formatPersonalId(ssn = ""): string {
  const digits = ssn.replace(/\D/g, "");
  if (digits.length === 10) return `${digits.slice(0, 6)}-${digits.slice(6)}`;
  return ssn;
}

function formatTimestamp(iso: string | null, timeZone: string): string {
  if (!iso) return "-";
  try {
    const fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    const parts = Object.fromEntries(fmt.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
    const tzLabel = timeZone === "UTC" ? "UTC" : timeZone;
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} ${tzLabel}`;
  } catch {
    return iso;
  }
}

function signingMethodLabel(method: SigneeRecord["signingMethod"]): string {
  switch (method) {
    case "phone-eid":
      return "Simulated Mobile e-ID";
    case "draw":
      return "Electronic Drawn / Typed Signature";
    case "click":
      return "Electronic One-Click Confirmation";
  }
}

function decodeDataUrlPng(dataUrl?: string | null): Buffer | null {
  if (!dataUrl) return null;
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) return null;
  return Buffer.from(match[1], "base64");
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}

/**
 * Stamps visual signature blocks onto the PDF, optionally appends a full Signing
 * Certificate / Evidence page, and optionally seals the document with a real
 * detached ETSI.CAdES CMS cryptographic signature issued by the local Fauxtograph CA.
 */
export async function signPdf(params: {
  original: Buffer;
  process: SigningProcess;
  certDir: string;
  timeZone?: string;
}): Promise<Buffer> {
  const { original, process: proc, certDir, timeZone = "UTC" } = params;
  const pdf = await PDFDocument.load(original);
  const { font, bold, unicode } = await loadFonts(pdf);
  const clean = (s: string) => safeText(s, unicode);

  const originalDigest = crypto.createHash("sha256").update(original).digest("hex");
  pdf.setTitle(`SIGNED: ${proc.pdfFileName.replace(/\.pdf$/i, "")}`, { showInWindowTitleBar: true });
  pdf.setProducer("Fauxtograph");
  pdf.setCreator("Fauxtograph");

  // 1. Visual signature blocks on the target page (BottomLastPage or TopFirstPage).
  const pages = pdf.getPages();
  const originalPageCount = pages.length;
  const atEnd = proc.signatureLocation === "BottomLastPage";
  const target = atEnd ? pages[pages.length - 1] : pages[0];
  const targetWidth = target.getWidth();
  const targetHeight = target.getHeight();

  const cols = 2;
  const boxW = Math.min(238, (targetWidth - 114) / 2);
  const boxH = 82;
  const gapX = 14;
  const gapY = 10;
  const leftMargin = (targetWidth - (boxW * cols + gapX)) / 2;
  const rows = Math.ceil(proc.signees.length / cols);

  let widgetRect: [number, number, number, number] | undefined;

  for (let i = 0; i < proc.signees.length; i += 1) {
    const s = proc.signees[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = leftMargin + col * (boxW + gapX);
    const y = atEnd
      ? 42 + (rows - 1 - row) * (boxH + gapY)
      : targetHeight - 40 - (row + 1) * boxH - row * gapY;

    // Keep boxes inside the page vertically even with many signees.
    const clampedY = Math.max(24, Math.min(targetHeight - boxH - 24, y));
    widgetRect ??= [x, clampedY, x + boxW, clampedY + boxH];

    target.drawRectangle({
      x,
      y: clampedY,
      width: boxW,
      height: boxH,
      color: TINT,
      borderColor: ACCENT,
      borderWidth: 0.85,
    });
    target.drawRectangle({ x, y: clampedY, width: 4.5, height: boxH, color: ACCENT });

    const drawLine = (str: string, dy: number, size: number, f: PDFFont, color = INK) =>
      target.drawText(clean(str), { x: x + 12, y: clampedY + boxH - dy, size, font: f, color });

    drawLine("ELECTRONIC SIGNATURE  |  FAUXTOGRAPH", 13, 6.2, bold, ACCENT);

    const pngBytes = decodeDataUrlPng(s.signatureImageDataUrl);
    if (pngBytes) {
      try {
        const sigImg = await pdf.embedPng(pngBytes);
        const scaled = sigImg.scaleToFit(boxW - 28, 22);
        target.drawImage(sigImg, {
          x: x + 12,
          y: clampedY + boxH - 38,
          width: scaled.width,
          height: scaled.height,
        });
        drawLine(truncateText(s.name, 34), 48, 8.5, bold, INK);
      } catch {
        drawLine(truncateText(s.name, 30), 29, 12.5, bold, INK);
      }
    } else if (s.typedSignature) {
      drawLine(truncateText(s.typedSignature, 28), 30, 13.5, bold, INK);
      drawLine(truncateText(s.name, 34), 44, 8, font, MUTED);
    } else {
      drawLine(truncateText(s.name, 30), 29, 12.5, bold, INK);
    }

    const idLine =
      !s.hidePersonalCode && s.ssn ? `ID: ${formatPersonalId(s.ssn)}` : s.email || "";
    if (idLine) {
      drawLine(truncateText(idLine, 38), 57, 7.6, font, INK);
    }
    drawLine(formatTimestamp(s.signedAt, timeZone), 67, 7.4, font, MUTED);
    drawLine(truncateText(`Reason: ${s.reason || "Document approval"}`, 40), 76.5, 7.2, font, MUTED);
  }

  // 2. Evidence / Signing Certificate page(s).
  if (proc.includeEvidencePage) {
    const newEvidencePage = () => {
      const p = pdf.addPage([595.304, 841.89]);
      // Top teal accent bar
      p.drawRectangle({ x: 0, y: 834, width: 595.304, height: 8, color: ACCENT });
      return p;
    };

    let page = newEvidencePage();
    const draw = (
      targetPage: typeof page,
      str: string,
      x: number,
      y: number,
      size: number,
      f: PDFFont = font,
      color = INK
    ) => targetPage.drawText(clean(str), { x, y, size, font: f, color });
    const rule = (targetPage: typeof page, y: number) =>
      targetPage.drawLine({ start: { x: 52, y }, end: { x: 543, y }, thickness: 0.7, color: LINE });

    // Fauxtograph emblem + header
    if (fs.existsSync(LOGO_PNG_PATH)) {
      const logoImg = await pdf.embedPng(fs.readFileSync(LOGO_PNG_PATH));
      const logoDims = logoImg.scaleToFit(34, 46);
      page.drawImage(logoImg, {
        x: 52,
        y: 770,
        width: logoDims.width,
        height: logoDims.height,
      });
      draw(page, "FAUXTOGRAPH", 52 + logoDims.width + 10, 788, 13, bold, INK);
      draw(page, "ELECTRONIC SIGNING", 52 + logoDims.width + 10, 775, 7.5, bold, ACCENT);
    } else {
      page.drawCircle({ x: 66, y: 784, size: 14, color: ACCENT });
      page.drawSvgPath("M -5 0 L -1.5 3.6 L 5.5 -4", {
        x: 66,
        y: 784,
        borderColor: rgb(1, 1, 1),
        borderWidth: 1.8,
      });
      draw(page, "FAUXTOGRAPH", 88, 780, 12, bold, ACCENT);
    }
    draw(page, "Signing Certificate & Audit Trail", 52, 738, 21, bold, INK);
    draw(
      page,
      "Simulated Electronic Signature Record — Local Demonstration Seal",
      52,
      720,
      10,
      font,
      MUTED
    );
    rule(page, 708);

    let y = 688;
    const row = (label: string, value: string) => {
      draw(page, label, 52, y, 8.8, font, MUTED);
      draw(page, truncateText(value, 64), 192, y, 9.2, font, INK);
      y -= 17;
    };

    row("Document", proc.pdfFileName);
    row("Process Key", proc.key);
    row("Sender", proc.senderName || proc.user || "Fauxtograph Workbench");
    row("Created", formatTimestamp(proc.createdAt, timeZone));
    row("Completed", formatTimestamp(proc.completedAt, timeZone));
    row("Original Pages", String(originalPageCount));
    draw(page, "Original SHA-256", 52, y, 8.8, font, MUTED);
    draw(page, originalDigest.slice(0, 32), 192, y, 8.8, font, INK);
    draw(page, originalDigest.slice(32), 192, y - 11.5, 8.8, font, INK);
    y -= 34;

    for (const s of proc.signees) {
      if (y < 190) {
        page = newEvidencePage();
        draw(page, "Signing Certificate & Audit Trail (continued)", 52, 780, 14, bold, INK);
        rule(page, 766);
        y = 744;
      }
      rule(page, y + 10);
      y -= 12;
      page.drawCircle({ x: 60, y: y + 4, size: 7.5, color: GREEN });
      page.drawSvgPath("M -3.5 0 L -1 2.5 L 3.8 -2.8", {
        x: 60,
        y: y + 4,
        borderColor: rgb(1, 1, 1),
        borderWidth: 1.5,
      });
      draw(page, s.name, 78, y, 12.5, bold, INK);
      y -= 22;
      if (!s.hidePersonalCode && s.ssn) row("Personal ID", formatPersonalId(s.ssn));
      row("Email", s.email || "-");
      if (s.phoneNumber) row("Phone", s.phoneNumber);
      row("Signing Method", signingMethodLabel(s.signingMethod));
      row("Reason", s.reason || "Document approval");
      row("Document Opened", formatTimestamp(s.viewedAt, timeZone));
      row("Approval Requested", formatTimestamp(s.requestedAt, timeZone));
      row("Signed At", formatTimestamp(s.signedAt, timeZone));
      y -= 8;
    }

    rule(page, Math.max(66, y + 4));
    const footerY = Math.max(48, y - 14);
    draw(
      page,
      proc.applyCryptographicSeal
        ? "Sealed with a local Fauxtograph CMS/CAdES certificate (for demo/testing only; non-binding). Modifying this PDF invalidates the seal."
        : "Electronic signature audit summary generated by Fauxtograph (for demonstration and testing only; non-binding).",
      52,
      footerY,
      8.2,
      font,
      MUTED
    );
  }

  // 3. Cryptographic detached CMS/CAdES digital seal (optional, enabled by default).
  if (!proc.applyCryptographicSeal) {
    return Buffer.from(await pdf.save({ useObjectStreams: false }));
  }

  const certs = ensureSigningCerts(certDir);
  const ctx = pdf.context;
  const sig = ctx.register(
    ctx.obj({
      Type: "Sig",
      Filter: "Adobe.PPKLite",
      SubFilter: "ETSI.CAdES.detached",
      ByteRange: [0, RANGE_PAD, RANGE_PAD, RANGE_PAD],
      Contents: PDFHexString.of("0".repeat(CONTENTS_BYTES * 2)),
      Reason: PDFHexString.fromText("Fauxtograph Electronic Signature Seal"),
      Name: PDFHexString.fromText("Fauxtograph Demo Seal"),
      M: PDFString.fromDate(new Date()),
    })
  );
  const widget = ctx.register(
    ctx.obj({
      Type: "Annot",
      Subtype: "Widget",
      FT: "Sig",
      Rect: widgetRect ?? [0, 0, 0, 0],
      V: sig,
      T: PDFString.of("FauxtographSignature"),
      F: 132,
      P: target.ref,
    })
  );
  target.node.addAnnot(widget);
  pdf.catalog.set(
    PDFName.of("AcroForm"),
    ctx.obj({ SigFlags: PDFNumber.of(3), Fields: [widget] })
  );

  const out = Buffer.from(await pdf.save({ useObjectStreams: false }));
  const text = out.toString("latin1");
  const open = text.indexOf(`<${"0".repeat(200)}`);
  const close = open + CONTENTS_BYTES * 2 + 2;
  const rangePlaceholder = `[ 0 ${RANGE_PAD} ${RANGE_PAD} ${RANGE_PAD} ]`;
  const rangeAt = text.indexOf(rangePlaceholder);
  if (open < 0 || rangeAt < 0) {
    throw new Error("Could not locate PDF signature placeholder");
  }
  const actualRange = `[ 0 ${open} ${close} ${out.length - close} ]`;
  if (actualRange.length > rangePlaceholder.length) {
    throw new Error("PDF ByteRange exceeded placeholder width");
  }
  out.write(actualRange.padEnd(rangePlaceholder.length, " "), rangeAt, "latin1");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fauxtograph-sign-"));
  try {
    const signedBytesPath = path.join(tmpDir, "bytes.bin");
    fs.writeFileSync(signedBytesPath, Buffer.concat([out.subarray(0, open), out.subarray(close)]));
    const cms = execFileSync("openssl", [
      "cms",
      "-sign",
      "-binary",
      "-cades",
      "-md",
      "sha256",
      "-outform",
      "DER",
      "-in",
      signedBytesPath,
      "-signer",
      certs.sealCert,
      "-inkey",
      certs.sealKey,
      "-certfile",
      certs.caCert,
    ]);
    if (cms.length > CONTENTS_BYTES) {
      throw new Error(`CMS signature (${cms.length}B) exceeds placeholder (${CONTENTS_BYTES}B)`);
    }
    out.write(cms.toString("hex"), open + 1, "latin1");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return out;
}

/**
 * Verifies the detached CMS/CAdES cryptographic seal embedded in a PDF against
 * Fauxtograph's local Demo CA certificate, detecting any post-signing tampering.
 */
export function verifyPdfSeal(pdfBuffer: Buffer, certDir: string): SealVerificationResult {
  const pdfSha256 = crypto.createHash("sha256").update(pdfBuffer).digest("hex");
  const latin1 = pdfBuffer.toString("latin1");

  const byteRangeMatch = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(latin1);
  if (!byteRangeMatch) {
    return {
      sealed: false,
      valid: false,
      tampered: false,
      signer: null,
      issuer: null,
      signingTime: null,
      byteRange: null,
      pdfSha256,
      detail: "No cryptographic signature dictionary found in this PDF.",
    };
  }

  const byteRange = byteRangeMatch.slice(1, 5).map(Number);
  const [off1, len1, off2, len2] = byteRange;
  if (off1 !== 0 || off2 <= len1 || off2 + len2 > pdfBuffer.length) {
    return {
      sealed: true,
      valid: false,
      tampered: true,
      signer: null,
      issuer: null,
      signingTime: null,
      byteRange,
      pdfSha256,
      detail: "Invalid signature ByteRange bounds.",
    };
  }

  const hexRegion = latin1.slice(len1, off2).trim();
  if (!hexRegion.startsWith("<") || !hexRegion.endsWith(">")) {
    return {
      sealed: true,
      valid: false,
      tampered: true,
      signer: null,
      issuer: null,
      signingTime: null,
      byteRange,
      pdfSha256,
      detail: "Malformed signature Contents hex string.",
    };
  }

  const rawHex = hexRegion.slice(1, -1).replace(/\s+/g, "");
  const fullBuf = Buffer.from(rawHex, "hex");
  let der = fullBuf;
  // Parse the exact ASN.1 DER outer SEQUENCE length so trailing 0x00 bytes inside
  // the signature are never truncated while zero-padding after the DER object is stripped.
  if (fullBuf.length >= 2 && fullBuf[0] === 0x30) {
    const lenByte = fullBuf[1];
    if (lenByte < 0x80) {
      der = fullBuf.subarray(0, 2 + lenByte);
    } else {
      const numBytes = lenByte & 0x7f;
      if (numBytes >= 1 && numBytes <= 4 && fullBuf.length >= 2 + numBytes) {
        let bodyLen = 0;
        for (let i = 0; i < numBytes; i += 1) {
          bodyLen = (bodyLen << 8) | fullBuf[2 + i];
        }
        if (2 + numBytes + bodyLen <= fullBuf.length) {
          der = fullBuf.subarray(0, 2 + numBytes + bodyLen);
        }
      }
    }
  }
  const signedData = Buffer.concat([
    pdfBuffer.subarray(off1, off1 + len1),
    pdfBuffer.subarray(off2, off2 + len2),
  ]);
  const coversWholeFile = off2 + len2 === pdfBuffer.length;

  const certs = ensureSigningCerts(certDir);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fauxtograph-verify-"));
  try {
    const contentPath = path.join(tmpDir, "content.bin");
    const sigPath = path.join(tmpDir, "sig.der");
    const signerCertPath = path.join(tmpDir, "signer.pem");
    fs.writeFileSync(contentPath, signedData);
    fs.writeFileSync(sigPath, der);

    let signer: string | null = null;
    let issuer: string | null = null;
    try {
      execFileSync(
        "openssl",
        [
          "cms",
          "-verify",
          "-binary",
          "-inform",
          "DER",
          "-in",
          sigPath,
          "-content",
          contentPath,
          "-CAfile",
          certs.caCert,
          "-purpose",
          "any",
          "-signer",
          signerCertPath,
          "-out",
          path.join(tmpDir, "verified.out"),
        ],
        { stdio: "pipe" }
      );
      const certInfo = execFileSync(
        "openssl",
        ["x509", "-in", signerCertPath, "-noout", "-subject", "-issuer"],
        { encoding: "utf8" }
      );
      signer = certInfo.match(/subject=(.*)/)?.[1]?.trim() ?? null;
      issuer = certInfo.match(/issuer=(.*)/)?.[1]?.trim() ?? null;

      const dateMatch = /\/M\s*\(D:(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(latin1);
      const signingTime = dateMatch
        ? `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}T${dateMatch[4]}:${dateMatch[5]}:${dateMatch[6]}Z`
        : null;

      if (!coversWholeFile) {
        return {
          sealed: true,
          valid: false,
          tampered: true,
          signer,
          issuer,
          signingTime,
          byteRange,
          pdfSha256,
          detail: "Extra bytes were appended after the signed PDF byte range.",
        };
      }

      return {
        sealed: true,
        valid: true,
        tampered: false,
        signer,
        issuer,
        signingTime,
        byteRange,
        pdfSha256,
        detail: "Cryptographic CMS/CAdES seal verified intact against local Fauxtograph Demo CA.",
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return {
        sealed: true,
        valid: false,
        tampered: true,
        signer,
        issuer,
        signingTime: null,
        byteRange,
        pdfSha256,
        detail: `Seal verification failed (document modified or untrusted certificate): ${msg.split("\n")[0]}`,
      };
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
