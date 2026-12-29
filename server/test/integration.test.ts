import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { PDFDocument } from "pdf-lib";
import { createApp, type FauxtographApp } from "../src/app.js";
import { createEditorToken } from "../src/services/wopiEditor.js";

const TINY_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("Fauxtograph end-to-end integration", () => {
  let tmpDir: string;
  let instance: FauxtographApp;
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fauxtograph-e2e-"));
    // Bind to ephemeral port 0 first, then configure publicUrl cleanly.
    instance = createApp({
      dataDir: tmpDir,
      exportDir: path.join(tmpDir, "exports"),
      exportEnabled: true,
      officeUrl: "http://127.0.0.1:19980", // unreachable -> exercises local soffice fallback
      signingConfirmMs: 0,
      smtp: null,
    });
    server = http.createServer(instance.app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Expected TCP address");
    baseUrl = `http://127.0.0.1:${addr.port}`;
    instance.config.publicUrl = baseUrl;
  });

  after(async () => {
    instance.dispose();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function req(method: string, urlPath: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      // Non-JSON response
    }
    return { status: res.status, headers: res.headers, text, json: json as Record<string, any> };
  }

  it("supports template generation, WOPI editing & conflict checks, multi-party sequential signing, CMS verification, and all delivery mechanisms", async () => {
    // 1. Register built-in webhook sink endpoint
    const epRes = await req("POST", "/api/webhooks/endpoints", {
      name: "Local Test Sink",
      url: `${baseUrl}/api/webhooks/sink`,
    });
    assert.equal(epRes.status, 201);

    // 2. List templates & generate Mutual NDA
    const tplRes = await req("GET", "/api/templates");
    assert.equal(tplRes.status, 200);
    assert.ok(tplRes.json.templates.length >= 4);

    const createRes = await req("POST", "/api/documents/from-template", {
      templateId: "mutual-nda",
      title: "Partner NDA 2026",
      senderName: "Northwind Studio",
      blanks: {
        PARTY_A_NAME: "Northwind Studio LLC",
        PARTY_B_NAME: "Cascade Systems Inc.",
      },
    });
    assert.equal(createRes.status, 201);
    const docId = createRes.json.document.id as string;
    const textVersion = createRes.json.document.textVersion as string;
    const generatedAt = createRes.json.document.generatedAt as string;

    // 3. Verify rendered draft PDF
    const pdfRes = await fetch(`${baseUrl}/api/documents/${docId}/pdf`);
    assert.equal(pdfRes.status, 200);
    const draftPdf = Buffer.from(await pdfRes.arrayBuffer());
    assert.equal(draftPdf.subarray(0, 5).toString("latin1"), "%PDF-");

    // 4. Exercise WOPI protocol directly (token auth, GetFile, stale PutFile 409, valid PutFile + bookmark sync)
    const token = createEditorToken(
      {
        docId,
        editorId: "u1",
        editorName: "Editor User",
        origin: baseUrl,
        expiresAt: Date.now() + 60_000,
      },
      instance.config.editorSecret
    );
    const wopiBase = `/api/wopi/files/${docId}/${textVersion}`;

    // Missing / forged tokens rejected
    assert.equal((await fetch(`${baseUrl}${wopiBase}`)).status, 401);
    assert.equal((await fetch(`${baseUrl}${wopiBase}?access_token=${token.slice(0, -2)}aa`)).status, 401);

    // Valid CheckFileInfo & GetFile
    const infoRes = await req("GET", `${wopiBase}?access_token=${token}`);
    assert.equal(infoRes.status, 200);
    assert.equal(infoRes.json.UserFriendlyName, "Editor User");
    assert.equal(infoRes.json.Version, generatedAt);

    const fodtRes = await fetch(`${baseUrl}${wopiBase}/contents?access_token=${token}`);
    assert.equal(fodtRes.status, 200);
    const originalFodt = await fodtRes.text();
    assert.ok(originalFodt.includes("Northwind Studio LLC"));

    // Invalid non-FODT rejected with 400
    const badPut = await fetch(`${baseUrl}${wopiBase}/contents?access_token=${token}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: Buffer.from("%PDF-1.7"),
    });
    assert.equal(badPut.status, 400);

    // Stale timestamp rejected with 409 COOLStatusCode 1010
    const stalePut = await fetch(`${baseUrl}${wopiBase}/contents?access_token=${token}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-COOL-WOPI-Timestamp": "2020-01-01T00:00:00.000Z",
      },
      body: originalFodt,
    });
    assert.equal(stalePut.status, 409);
    assert.equal(((await stalePut.json()) as { COOLStatusCode: number }).COOLStatusCode, 1010);

    // Edit both free-form prose, a blank value, and delete GOVERNING_LAW bookmark
    const editedFodt = originalFodt
      .replace("Northwind Studio LLC", "Northwind Ventures LLC")
      .replace("MUTUAL NON-DISCLOSURE AGREEMENT", "CUSTOM MUTUAL NDA")
      .replace(
        /<text:bookmark-start text:name="blank_GOVERNING_LAW"\/>[\s\S]*?<text:bookmark-end text:name="blank_GOVERNING_LAW"\/>/,
        "Custom Arbitration Clause"
      );

    const okPut = await fetch(`${baseUrl}${wopiBase}/contents?access_token=${token}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-COOL-WOPI-Timestamp": generatedAt,
      },
      body: editedFodt,
    });
    assert.equal(okPut.status, 200);

    // Verify form blanks synced from editor AND lostBlanks tracked
    const afterEdit = await req("GET", `/api/documents/${docId}`);
    assert.equal(afterEdit.json.document.blanks.PARTY_A_NAME, "Northwind Ventures LLC");
    assert.deepEqual(afterEdit.json.document.lostBlanks, ["GOVERNING_LAW"]);
    assert.ok(afterEdit.json.document.editedAt);

    // Update another form blank -> manual edit ("CUSTOM MUTUAL NDA") must survive!
    await req("PATCH", `/api/documents/${docId}`, {
      blanks: { TERM_YEARS: "5" },
    });
    const fodtAfterPatch = await (await fetch(`${baseUrl}/api/documents/${docId}/fodt`)).text();
    assert.ok(fodtAfterPatch.includes("CUSTOM MUTUAL NDA"));
    assert.ok(fodtAfterPatch.includes(">5<"));

    // Restore original text -> manual prose reverted, updated form blanks retained!
    const restored = await req("POST", `/api/documents/${docId}/restore`);
    assert.equal(restored.status, 200);
    assert.equal(restored.json.document.editedAt, null);
    assert.deepEqual(restored.json.document.lostBlanks, []);
    assert.equal(restored.json.document.blanks.TERM_YEARS, "5");

    // 5. Send for sequential multi-party signing (Signee 1: phone-eid, Signee 2: draw PNG)
    const sendRes = await req("POST", `/api/documents/${docId}/send`, {
      senderName: "Northwind Studio",
      signInOrder: true,
      signatureLocation: "BottomLastPage",
      includeEvidencePage: true,
      applyCryptographicSeal: true,
      deliveryChannels: ["inbox", "direct-link", "webhook", "export-dir"],
      signees: [
        {
          name: "Alice Mercer",
          email: "alice@example.com",
          phoneNumber: "555-0101",
          signingMethod: "phone-eid",
        },
        {
          name: "Bob Vance",
          email: "bob@example.com",
          signingMethod: "draw",
        },
      ],
    });
    assert.equal(sendRes.status, 201);
    const proc = sendRes.json.signingProcess;
    const [s1, s2] = proc.signees;

    // Sequential check: Signee 2 cannot sign before Signee 1!
    const premature = await req("POST", `/s/${proc.key}/${s2.key}/sign`, {
      method: "draw",
      signatureImageDataUrl: TINY_PNG_DATA_URL,
    });
    assert.equal(premature.status, 409);
    assert.equal(premature.json.error, "waiting_for_previous_signee");

    // Signee 1 views data & signs via simulated phone e-ID (confirmMs = 0 -> immediate)
    const s1Data = await req("GET", `/s/${proc.key}/${s1.key}/data`);
    assert.equal(s1Data.status, 200);
    assert.ok(s1Data.json.pageCount >= 1);

    // Page PNG rendered via pdftoppm
    const page1Res = await fetch(`${baseUrl}/s/${proc.key}/${s1.key}/page/1`);
    assert.equal(page1Res.status, 200);
    assert.equal(page1Res.headers.get("content-type"), "image/png");

    const s1Sign = await req("POST", `/s/${proc.key}/${s1.key}/sign`, {
      method: "phone-eid",
      phoneNumber: "555-0101",
    });
    assert.equal(s1Sign.status, 200);
    assert.equal(s1Sign.json.signed, true);
    assert.equal(s1Sign.json.completed, false);
    assert.match(s1Sign.json.controlCode, /^\d{4}$/);

    // Signee 2 can now sign via drawn PNG signature!
    const s2Sign = await req("POST", `/s/${proc.key}/${s2.key}/sign`, {
      method: "draw",
      signatureImageDataUrl: TINY_PNG_DATA_URL,
    });
    assert.equal(s2Sign.status, 200);
    assert.equal(s2Sign.json.signed, true);
    assert.equal(s2Sign.json.completed, true);

    // 6. Verify completed document, CMS/CAdES cryptographic seal, and ALL delivery channels!
    const verifyRes = await req("GET", `/api/signing/${proc.key}/verify`);
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.json.seal.sealed, true);
    assert.equal(verifyRes.json.seal.valid, true);
    assert.equal(verifyRes.json.seal.tampered, false);

    // Direct tokenized download link & Taktikal-style download link
    const dl1 = await fetch(`${baseUrl}/api/downloads/${s1.downloadToken}`);
    assert.equal(dl1.status, 200);
    assert.equal(Buffer.from(await dl1.arrayBuffer()).subarray(0, 5).toString("latin1"), "%PDF-");

    const dlTaktikal = await fetch(`${baseUrl}/${proc.key}/${s2.key}.pdf`);
    assert.equal(dlTaktikal.status, 200);
    assert.equal(Buffer.from(await dlTaktikal.arrayBuffer()).subarray(0, 5).toString("latin1"), "%PDF-");

    // QR code SVG endpoint
    const qrRes = await fetch(`${baseUrl}/api/qr?url=${encodeURIComponent(s1.downloadUrl)}`);
    assert.equal(qrRes.status, 200);
    assert.ok((await qrRes.text()).includes("<svg"));

    // Built-in Mock Inbox received invites + signed copies with PDF attachments
    const inboxRes = await req("GET", "/api/inbox");
    assert.equal(inboxRes.status, 200);
    const signedMails = inboxRes.json.messages.filter(
      (m: { attachments: unknown[]; meta?: { kind?: string } }) =>
        m.meta?.kind === "signed-copy" && m.attachments.length === 1
    );
    assert.equal(signedMails.length, 2);

    // Local export directory has both PDF and .audit.json sidecar
    const finalProcRes = await req("GET", `/api/signing/${proc.key}`);
    const exportPath = finalProcRes.json.process.exportPath as string;
    assert.ok(exportPath && fs.existsSync(exportPath));
    assert.ok(fs.existsSync(exportPath.replace(/\.pdf$/, ".audit.json")));

    // Webhook sink received HMAC-verified AllSigned (EventType 2) with SignedDocument!
    const sinkRes = await req("GET", "/api/webhooks/sink");
    const allSignedHit = sinkRes.json.entries.find(
      (e: { processKey: string; eventType: number }) =>
        e.processKey === proc.key && e.eventType === 2
    );
    assert.ok(allSignedHit, "Expected AllSigned webhook in local sink");
    assert.equal(allSignedHit.signatureValid, true);
    assert.equal(allSignedHit.hasSignedDocument, true);
  });

  it("supports direct user PDF upload and editable file upload with auto-discovered {{PLACEHOLDERS}}", async () => {
    // Upload a user-provided PDF directly
    const pdfDoc = await PDFDocument.create();
    pdfDoc.addPage([595, 842]).drawText("User supplied PDF", { x: 50, y: 750 });
    const pdfBytes = Buffer.from(await pdfDoc.save());

    const pdfForm = new FormData();
    pdfForm.append("file", new Blob([pdfBytes], { type: "application/pdf" }), "custom-upload.pdf");
    const upPdfRes = await fetch(`${baseUrl}/api/documents/upload`, {
      method: "POST",
      body: pdfForm,
    });
    assert.equal(upPdfRes.status, 201);
    const upPdfJson = (await upPdfRes.json()) as { document: { editable: boolean; source: string } };
    assert.equal(upPdfJson.document.editable, false);
    assert.equal(upPdfJson.document.source, "upload-pdf");

    // Upload a plain text template with {{CUSTOM_CLIENT}} placeholder -> converted to editable FODT!
    const txtForm = new FormData();
    txtForm.append(
      "file",
      new Blob(["Agreement for {{CUSTOM_CLIENT}} effective {{START_DATE}}."], { type: "text/plain" }),
      "custom-letter.txt"
    );
    const upTxtRes = await fetch(`${baseUrl}/api/documents/upload`, {
      method: "POST",
      body: txtForm,
    });
    assert.equal(upTxtRes.status, 201);
    const upTxtJson = (await upTxtRes.json()) as {
      document: { editable: boolean; fields: { key: string }[] };
    };
    assert.equal(upTxtJson.document.editable, true);
    assert.deepEqual(
      upTxtJson.document.fields.map((f) => f.key),
      ["CUSTOM_CLIENT", "START_DATE"]
    );
  });

  it("serves the drop-in Taktikal-compatible POST /api/management/signing API", async () => {
    const pdfDoc = await PDFDocument.create();
    pdfDoc.addPage([595, 842]).drawText("External API Contract", { x: 50, y: 750 });
    const pdfB64 = Buffer.from(await pdfDoc.save()).toString("base64");

    // Unauthorized without Basic auth
    const unauth = await req("POST", "/api/management/signing", {});
    assert.equal(unauth.status, 401);

    const authHeader = `Basic ${Buffer.from(
      `${instance.config.signingCompanyKey}:${instance.config.signingApiKey}`
    ).toString("base64")}`;

    // Validation error when Qualified signee lacks 10-digit SSN
    const badSsn = await req(
      "POST",
      "/api/management/signing",
      {
        pdfDocument: pdfB64,
        pdfFileName: "external.pdf",
        flowKey: instance.config.signingFlowKey,
        createSignees: [
          { name: "Jane Doe", email: "jane@example.com", signatureType: "Qualified", ssn: "123" },
        ],
      },
      { Authorization: authHeader }
    );
    assert.equal(badSsn.status, 400);

    // Valid Taktikal request
    const okRes = await req(
      "POST",
      "/api/management/signing",
      {
        pdfDocument: pdfB64,
        pdfFileName: "external-contract.pdf",
        flowKey: instance.config.signingFlowKey,
        signatureLocation: "BottomLastPage",
        meta: { companyName: "External Corp", ref: "ext-42" },
        createSignees: [
          {
            name: "Jane Doe",
            email: "jane@example.com",
            ssn: "0101901189",
            phoneNumber: "5551234",
            signatureType: "Qualified",
            communicationDeliveryType: "Email",
          },
        ],
      },
      { Authorization: authHeader }
    );
    assert.equal(okRes.status, 200);
    assert.match(okRes.json.key, /^sp[0-9a-f]{32}$/);
    assert.match(okRes.json.signees[0].url, /\/s\/sp[0-9a-f]{32}\/si[0-9a-f]{32}$/);

    // Complete signing and verify PDF download
    const signRes = await req(
      "POST",
      `/s/${okRes.json.key}/${okRes.json.signees[0].key}/sign`,
      { phoneNumber: "5551234" }
    );
    assert.equal(signRes.status, 200);
    assert.equal(signRes.json.completed, true);

    const dlRes = await fetch(`${baseUrl}/${okRes.json.key}/${okRes.json.signees[0].key}.pdf`);
    assert.equal(dlRes.status, 200);
  });
});
