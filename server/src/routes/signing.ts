import crypto from "node:crypto";
import path from "node:path";
import { Router } from "express";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import { DeliveryService } from "../services/deliveryService.js";
import { SigningService } from "../services/signingService.js";
import type { DataStore } from "../store.js";
import type { DeliveryChannel, SignatureLocation } from "../types.js";

const sameText = (a: string, b: string) => {
  const hash = (x: string) => crypto.createHash("sha256").update(x).digest();
  return crypto.timingSafeEqual(hash(a), hash(b));
};

const redeliverSchema = z.object({
  channels: z
    .array(z.enum(["inbox", "direct-link", "webhook", "smtp", "export-dir"]))
    .optional(),
  signeeKey: z.string().optional(),
});

export function createSigningRouters(params: {
  signing: SigningService;
  delivery: DeliveryService;
  store: DataStore;
  config: AppConfig;
}) {
  const { signing, delivery, store, config } = params;
  const basicAuth = `Basic ${Buffer.from(`${config.signingCompanyKey}:${config.signingApiKey}`).toString("base64")}`;

  // ── 1. Taktikal-compatible management API + Workbench signing API ───────────
  const apiRouter = Router();

  /**
   * Drop-in Taktikal-compatible endpoint: `POST /api/management/signing`
   * Matches Taktikal's single-document signing contract (Basic auth, base64 pdfDocument,
   * createSignees, Standard Webhooks delivery, and `/s/{processKey}/{signeeKey}` URLs).
   */
  apiRouter.post("/management/signing", async (req, res) => {
    const auth = req.headers.authorization ?? "";
    if (!sameText(auth, basicAuth)) {
      res.status(401).json({
        responseStatus: {
          errorCode: "Unauthorized",
          message: "Invalid company key or API key",
          errors: [],
        },
      });
      return;
    }

    const b = (req.body ?? {}) as Record<string, unknown>;
    const errors: { errorCode: string; fieldName: string; message: string }[] = [];
    const check = (ok: unknown, fieldName: string, message: string) => {
      if (!ok) errors.push({ errorCode: "Invalid", fieldName, message });
    };

    const pdf = Buffer.from(String(b.pdfDocument ?? ""), "base64");
    const signees = Array.isArray(b.createSignees)
      ? (b.createSignees as Record<string, unknown>[])
      : [];

    check(b.flowKey === config.signingFlowKey, "FlowKey", "Unknown flow key");
    check(pdf.subarray(0, 5).toString("latin1") === "%PDF-", "PdfDocument", "pdfDocument is not a base64 PDF");
    check(Boolean(b.pdfFileName), "PdfFileName", "pdfFileName is required with pdfDocument");
    check(signees.length > 0, "CreateSignees", "At least one signee is required");

    for (const s of signees) {
      check(s.name && s.email, "CreateSignees", "name and email are required");
      if (s.signatureType === "Qualified") {
        check(/^\d{10}$/.test(String(s.ssn ?? "")), "Ssn", "A Qualified signee needs a 10-digit ssn");
      }
    }

    if (errors.length > 0) {
      res.status(400).json({
        responseStatus: {
          errorCode: "ValidationException",
          message: errors[0].message,
          errors,
        },
      });
      return;
    }

    try {
      const location: SignatureLocation =
        b.signatureLocation === "TopFirstPage" ? "TopFirstPage" : "BottomLastPage";
      const deliveryChannels: DeliveryChannel[] = ["webhook", "direct-link", "inbox"];
      if (config.exportEnabled) deliveryChannels.push("export-dir");

      const proc = await signing.createProcess({
        pdf,
        pdfFileName: path.basename(String(b.pdfFileName)),
        flowKey: String(b.flowKey),
        user: typeof b.user === "string" ? b.user : "api@fauxtograph.local",
        senderName:
          typeof (b.meta as Record<string, string> | undefined)?.companyName === "string"
            ? (b.meta as Record<string, string>).companyName
            : "Fauxtograph",
        meta: (b.meta && typeof b.meta === "object" ? b.meta : {}) as Record<string, string>,
        requiresAuth: Boolean(b.requiresAuth),
        signInOrder: Boolean(b.signInOrder),
        signatureLocation: location,
        flattenDocument: b.flattenDocument !== false,
        expireDate: typeof b.expireDate === "string" ? b.expireDate : undefined,
        deliveryChannels,
        signees: signees.map((s) => ({
          name: String(s.name ?? ""),
          email: String(s.email ?? ""),
          phoneNumber: typeof s.phoneNumber === "string" ? s.phoneNumber : "",
          ssn: typeof s.ssn === "string" ? s.ssn : "",
          address: typeof s.address === "string" ? s.address : "",
          postalCode: typeof s.postalCode === "string" ? s.postalCode : "",
          city: typeof s.city === "string" ? s.city : "",
          reason: typeof s.reason === "string" ? s.reason : "Electronic signature",
          signatureType: typeof s.signatureType === "string" ? s.signatureType : "Qualified",
          hidePersonalCode: Boolean(s.hidePersonalCode),
          language: typeof s.language === "string" ? s.language : "En",
          signingMethod: "phone-eid",
          communicationDeliveryType:
            String(s.communicationDeliveryType ?? "").toLowerCase() === "email" ? "Email" : "None",
        })),
      });

      res.status(200).json(signing.toTaktikalView(proc));
    } catch (error) {
      res.status(500).json({
        responseStatus: {
          errorCode: "InternalError",
          message: error instanceof Error ? error.message : "Failed to create signing process",
          errors: [],
        },
      });
    }
  });

  // Workbench signing management endpoints
  apiRouter.get("/signing", (_req, res) => {
    res.json({
      processes: signing.listProcesses().map((p) => signing.toWorkbenchView(p)),
    });
  });

  apiRouter.get("/signing/:processKey", (req, res) => {
    const proc = signing.getProcess(req.params.processKey);
    if (!proc) {
      res.status(404).json({ error: "Signing process not found" });
      return;
    }
    const seal = proc.status === "Completed" ? signing.verifySeal(proc.key) : null;
    res.json({ process: signing.toWorkbenchView(proc), seal });
  });

  apiRouter.post("/signing/:processKey/cancel", async (req, res) => {
    try {
      const proc = await signing.cancelProcess(req.params.processKey);
      if (!proc) {
        res.status(404).json({ error: "Signing process not found" });
        return;
      }
      res.json({ process: signing.toWorkbenchView(proc) });
    } catch (error) {
      const status = (error as { status?: number })?.status ?? 500;
      res.status(status).json({ error: error instanceof Error ? error.message : "Error" });
    }
  });

  apiRouter.post("/signing/:processKey/redeliver", async (req, res) => {
    try {
      const body = redeliverSchema.parse(req.body ?? {});
      const proc = await signing.redeliver(req.params.processKey, body);
      res.json({ process: signing.toWorkbenchView(proc) });
    } catch (error) {
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: "VALIDATION_ERROR", details: error.flatten() });
        return;
      }
      const status = (error as { status?: number })?.status ?? 500;
      res.status(status).json({ error: error instanceof Error ? error.message : "Error" });
    }
  });

  apiRouter.get("/signing/:processKey/verify", (req, res) => {
    const seal = signing.verifySeal(req.params.processKey);
    if (!seal) {
      res.status(404).json({ error: "Signed PDF not found for this process" });
      return;
    }
    res.json({ seal });
  });

  apiRouter.get("/signing/:processKey/signed.pdf", (req, res) => {
    const proc = signing.getProcess(req.params.processKey);
    const pdf = signing.getSignedPdf(req.params.processKey);
    if (!proc || !pdf) {
      res.status(404).json({ error: "Signed PDF not available" });
      return;
    }
    res
      .status(200)
      .set({
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(proc.pdfFileName)}`,
        "Cache-Control": "no-store",
      })
      .send(pdf);
  });

  apiRouter.get("/signing/:processKey/original.pdf", (req, res) => {
    const proc = signing.getProcess(req.params.processKey);
    const pdf = signing.getOriginalPdf(req.params.processKey);
    if (!proc || !pdf) {
      res.status(404).json({ error: "Original PDF not available" });
      return;
    }
    res
      .status(200)
      .set({
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(proc.pdfFileName)}`,
        "Cache-Control": "no-store",
      })
      .send(pdf);
  });

  // Tokenized signatory direct download
  apiRouter.get("/downloads/:token", (req, res) => {
    const hit = store.findByDownloadToken(req.params.token);
    if (!hit || hit.proc.status !== "Completed") {
      res.status(404).json({ error: "Signed document download not found or not yet completed" });
      return;
    }
    const pdf = signing.getSignedPdf(hit.proc.key);
    if (!pdf) {
      res.status(404).json({ error: "Signed PDF missing" });
      return;
    }
    res
      .status(200)
      .set({
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(hit.proc.pdfFileName)}`,
        "Cache-Control": "no-store",
      })
      .send(pdf);
  });

  // QR code SVG generator for signing links & download links
  apiRouter.get("/qr", async (req, res) => {
    const url = typeof req.query.url === "string" ? req.query.url : "";
    if (!url || url.length > 1000) {
      res.status(400).json({ error: "Query parameter `url` is required" });
      return;
    }
    try {
      const svg = await delivery.generateQrSvg(url);
      res.status(200).type("image/svg+xml").set("Cache-Control", "public, max-age=300").send(svg);
    } catch {
      res.status(500).json({ error: "Failed to generate QR code" });
    }
  });

  // ── 2. Signee interactive portal API (`/s/:processKey/:signeeKey/*`) ───────
  const signeeRouter = Router();

  signeeRouter.get("/s/:processKey/:signeeKey/data", (req, res) => {
    const hit = signing.markViewed(req.params.processKey, req.params.signeeKey);
    if (!hit) {
      res.status(404).json({ error: "process_not_found" });
      return;
    }
    const { proc, signee } = hit;
    if (proc.status === "Canceled") {
      res.status(410).json({ error: "process_canceled" });
      return;
    }
    if (new Date(proc.expireDate) < new Date() && !signee.signed) {
      res.status(410).json({ error: "process_expired" });
      return;
    }
    const waitingForTurn = signing.isWaitingForTurn(proc, signee);
    res.json({
      processKey: proc.key,
      signeeKey: signee.key,
      name: signee.name,
      email: signee.email,
      phoneNumber: signee.phoneNumber,
      reason: signee.reason,
      signingMethod: signee.signingMethod,
      signed: signee.signed,
      signedAt: signee.signedAt,
      completed: proc.status === "Completed",
      waitingForTurn,
      signInOrder: proc.signInOrder,
      senderName: proc.senderName,
      fileName: proc.pdfFileName,
      pageCount: proc.pageCount,
      consentPrompts: proc.consentPrompts,
      deliveryChannels: proc.deliveryChannels,
      downloadUrl: delivery.downloadUrl(signee),
      taktikalDownloadUrl: delivery.taktikalDownloadUrl(proc, signee),
      signeesProgress: proc.signees.map((s) => ({
        name: s.name,
        signed: s.signed,
        signedAt: s.signedAt,
        isCurrent: s.key === signee.key,
      })),
    });
  });

  signeeRouter.get("/s/:processKey/:signeeKey/page/:pageNumber", (req, res) => {
    const hit = store.findSignee(req.params.processKey, req.params.signeeKey);
    if (!hit) {
      res.status(404).json({ error: "process_not_found" });
      return;
    }
    const n = Number(req.params.pageNumber);
    if (!Number.isInteger(n) || n < 1 || n > hit.proc.pageCount) {
      res.status(404).json({ error: "no_such_page" });
      return;
    }
    const png = signing.getPagePng(hit.proc.key, n);
    if (!png) {
      res.status(404).json({ error: "page_image_missing" });
      return;
    }
    res.status(200).type("image/png").set("Cache-Control", "no-store").send(png);
  });

  signeeRouter.get("/s/:processKey/:signeeKey/status", (req, res) => {
    const hit = store.findSignee(req.params.processKey, req.params.signeeKey);
    if (!hit) {
      res.status(404).json({ error: "process_not_found" });
      return;
    }
    res.json({
      signed: hit.signee.signed,
      signedAt: hit.signee.signedAt,
      completed: hit.proc.status === "Completed",
      status: hit.proc.status,
      signedCount: hit.proc.signees.filter((s) => s.signed).length,
      totalSignees: hit.proc.signees.length,
    });
  });

  signeeRouter.post("/s/:processKey/:signeeKey/sign", async (req, res) => {
    try {
      const result = await signing.startSign(
        req.params.processKey,
        req.params.signeeKey,
        (req.body ?? {}) as Record<string, unknown>
      );
      res.status(200).json(result);
    } catch (error) {
      const err = error as { status?: number; code?: string; message?: string };
      res.status(err.status ?? 500).json({ error: err.code ?? err.message ?? "sign_failed" });
    }
  });

  signeeRouter.post("/s/:processKey/:signeeKey/approve", async (req, res) => {
    try {
      const proc = await signing.approveNow(req.params.processKey, req.params.signeeKey);
      if (!proc) {
        res.status(404).json({ error: "process_not_found" });
        return;
      }
      res.json({ signed: true, completed: proc.status === "Completed" });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : "approve_failed" });
    }
  });

  signeeRouter.post("/s/:processKey/:signeeKey/cancel", (req, res) => {
    signing.cancelPendingSign(req.params.signeeKey);
    res.json({ ok: true });
  });

  signeeRouter.get("/s/:processKey/:signeeKey/download", (req, res) => {
    const hit = store.findSignee(req.params.processKey, req.params.signeeKey);
    if (!hit || hit.proc.status !== "Completed") {
      res.status(404).json({ error: "signed_pdf_unavailable" });
      return;
    }
    const pdf = signing.getSignedPdf(hit.proc.key);
    if (!pdf) {
      res.status(404).json({ error: "signed_pdf_missing" });
      return;
    }
    res
      .status(200)
      .set({
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(hit.proc.pdfFileName)}`,
        "Cache-Control": "no-store",
      })
      .send(pdf);
  });

  // Taktikal-compatible direct download URL: GET /:processKey/:signeeKey.pdf
  signeeRouter.get(/^\/(sp[0-9a-f]{32})\/(si[0-9a-f]{32})\.pdf$/, (req, res) => {
    const processKey = String(req.params[0] ?? "");
    const signeeKey = String(req.params[1] ?? "");
    const hit = store.findSignee(processKey, signeeKey);
    if (!hit || hit.proc.status !== "Completed") {
      res.status(404).json({ error: "Signed document not found" });
      return;
    }
    const pdf = signing.getSignedPdf(hit.proc.key);
    if (!pdf) {
      res.status(404).json({ error: "Signed PDF missing" });
      return;
    }
    res
      .status(200)
      .set({
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(hit.proc.pdfFileName)}`,
        "Cache-Control": "no-store",
      })
      .send(pdf);
  });

  return { apiRouter, signeeRouter };
}
