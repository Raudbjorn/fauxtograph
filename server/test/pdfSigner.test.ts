import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { PDFDocument } from "pdf-lib";
import { ensureSigningCerts } from "../src/services/certs.js";
import { signPdf, verifyPdfSeal } from "../src/services/pdfSigner.js";
import type { SigningProcess } from "../src/types.js";

// Tiny valid 1x1 dark PNG data URL for testing drawn signature embedding.
const TINY_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

async function makeSamplePdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  page.drawText("Sample Agreement for Fauxtograph Testing", { x: 50, y: 760, size: 16 });
  return Buffer.from(await doc.save());
}

describe("pdfSigner & cryptographic sealing", () => {
  it("generates a local Fauxtograph CA, destroys ca.key, seals a PDF, verifies it, and detects tampering", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fauxtograph-pdf-test-"));
    try {
      const certs = ensureSigningCerts(tmpDir);
      assert.ok(fs.existsSync(certs.caCert));
      assert.ok(fs.existsSync(certs.sealCert));
      assert.ok(fs.existsSync(certs.sealKey));
      assert.equal(fs.existsSync(path.join(tmpDir, "ca.key")), false);

      const subject = execFileSync("openssl", ["x509", "-in", certs.sealCert, "-noout", "-subject"], {
        encoding: "utf8",
      });
      assert.match(subject, /Fauxtograph Demo Seal/);

      const original = await makeSamplePdf();
      const now = new Date().toISOString();
      const proc: SigningProcess = {
        key: "sp0123456789abcdef0123456789abcdef",
        documentId: "doc_test1234",
        status: "Completed",
        createdAt: now,
        completedAt: now,
        expireDate: now,
        flowKey: "fauxtograph-default-flow",
        user: "tester@example.com",
        senderName: "Northwind Studio",
        meta: {},
        pdfFileName: "Mutual NDA.pdf",
        requiresAuth: false,
        signInOrder: false,
        signatureLocation: "BottomLastPage",
        flattenDocument: true,
        includeEvidencePage: true,
        applyCryptographicSeal: true,
        consentPrompts: ["Agreed"],
        deliveryChannels: ["direct-link"],
        pageCount: 1,
        originalSha256: "abc",
        signedSha256: null,
        exportPath: null,
        deliveries: [],
        signees: [
          {
            key: "si00000000000000000000000000000001",
            name: "Alex Rivera",
            email: "alex@example.com",
            phoneNumber: "555-0142",
            ssn: "0101901189",
            address: "",
            postalCode: "",
            city: "",
            reason: "Party A approval",
            signatureType: "Electronic",
            hidePersonalCode: false,
            language: "En",
            signingMethod: "phone-eid",
            communicationDeliveryType: "Email",
            signed: true,
            viewedAt: now,
            requestedAt: now,
            signedAt: now,
            downloadToken: "tok_1234567890abcd",
          },
          {
            key: "si00000000000000000000000000000002",
            name: "Jordan Taylor",
            email: "jordan@example.com",
            phoneNumber: "",
            ssn: "",
            address: "",
            postalCode: "",
            city: "",
            reason: "Counter-signature",
            signatureType: "Electronic",
            hidePersonalCode: true,
            language: "En",
            signingMethod: "draw",
            communicationDeliveryType: "Email",
            signed: true,
            viewedAt: now,
            requestedAt: now,
            signedAt: now,
            signatureImageDataUrl: TINY_PNG_DATA_URL,
            downloadToken: "tok_abcd1234567890",
          },
        ],
      };

      const signed = await signPdf({ original, process: proc, certDir: tmpDir });
      assert.equal(signed.subarray(0, 5).toString("latin1"), "%PDF-");

      // Should have original page + 1 evidence page = 2 pages
      const loaded = await PDFDocument.load(signed);
      assert.equal(loaded.getPageCount(), 2);

      // Verify CMS/CAdES cryptographic seal
      const verification = verifyPdfSeal(signed, tmpDir);
      assert.equal(verification.sealed, true);
      assert.equal(verification.valid, true, verification.detail);
      assert.equal(verification.tampered, false);
      assert.match(verification.signer ?? "", /Fauxtograph Demo Seal/);

      // Flip a single byte in the signed portion -> seal must report tampered!
      const tampered = Buffer.from(signed);
      tampered[40] = tampered[40] ^ 0xff;
      const tamperedResult = verifyPdfSeal(tampered, tmpDir);
      assert.equal(tamperedResult.sealed, true);
      assert.equal(tamperedResult.valid, false);
      assert.equal(tamperedResult.tampered, true);

      // Appending trailing bytes after the signed ByteRange -> also flagged!
      const appended = Buffer.concat([signed, Buffer.from("\n% trailing tamper\n")]);
      const appendedResult = verifyPdfSeal(appended, tmpDir);
      assert.equal(appendedResult.valid, false);
      assert.equal(appendedResult.tampered, true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
