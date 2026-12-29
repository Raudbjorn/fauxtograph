import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { PDFDocument } from "pdf-lib";
import type { AppConfig } from "../config.js";
import type { DataStore } from "../store.js";
import type {
  DeliveryChannel,
  SignatureLocation,
  SigneeInput,
  SigneeRecord,
  SigningMethod,
  SigningProcess,
} from "../types.js";
import { DeliveryService } from "./deliveryService.js";
import { signPdf, verifyPdfSeal } from "./pdfSigner.js";
import { SIGNING_EVENT, WebhookService } from "./webhookService.js";

const execFileAsync = promisify(execFile);

const newKey = (prefix: string) => prefix + crypto.randomBytes(16).toString("hex");
const newToken = () => crypto.randomBytes(18).toString("base64url");

export const DEFAULT_CONSENT_PROMPTS = [
  "I have reviewed the document above and agree to sign it electronically.",
];

export const DEFAULT_DELIVERY_CHANNELS: DeliveryChannel[] = [
  "inbox",
  "direct-link",
  "webhook",
  "export-dir",
];

export interface CreateSigningOptions {
  pdf: Buffer;
  pdfFileName: string;
  documentId?: string | null;
  flowKey?: string;
  user?: string;
  senderName?: string;
  meta?: Record<string, string>;
  signees: SigneeInput[];
  signInOrder?: boolean;
  requiresAuth?: boolean;
  signatureLocation?: SignatureLocation;
  flattenDocument?: boolean;
  includeEvidencePage?: boolean;
  applyCryptographicSeal?: boolean;
  consentPrompts?: string[];
  deliveryChannels?: DeliveryChannel[];
  expireDate?: string;
}

export class SigningService {
  private readonly pendingTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly store: DataStore,
    private readonly config: AppConfig,
    private readonly delivery: DeliveryService,
    private readonly webhooks: WebhookService
  ) {}

  /** Shuts down any pending simulated phone approval timers cleanly. */
  dispose(): void {
    for (const timer of this.pendingTimers.values()) clearTimeout(timer);
    this.pendingTimers.clear();
  }

  /** Renders a PDF's pages as PNG images for the signing portal using pdftoppm. */
  private async renderPages(processKey: string, pdf: Buffer): Promise<number> {
    const dir = this.store.processPath(processKey);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const origPath = path.join(dir, "original.pdf");
    fs.writeFileSync(origPath, pdf);

    let pageCount = 1;
    try {
      const parsed = await PDFDocument.load(pdf);
      pageCount = parsed.getPageCount();
    } catch {
      // Keep fallback
    }

    try {
      await execFileAsync("pdftoppm", ["-r", "130", "-png", origPath, path.join(dir, "page")], {
        timeout: 60_000,
      });
      const files = fs
        .readdirSync(dir)
        .filter((f) => /^page-\d+\.png$/.test(f))
        .sort();
      files.forEach((f, idx) => fs.renameSync(path.join(dir, f), path.join(dir, `p${idx + 1}.png`)));
      if (files.length > 0) pageCount = files.length;
    } catch (error) {
      console.warn(
        `pdftoppm failed for ${processKey}; PDF preview fallback will still be available:`,
        error instanceof Error ? error.message : error
      );
    }

    return pageCount;
  }

  /** Formats a SigningProcess into the Taktikal API response shape. */
  toTaktikalView(proc: SigningProcess) {
    return {
      key: proc.key,
      signees: proc.signees.map((s) => ({
        name: s.name,
        ssn: s.ssn,
        phoneNumber: s.phoneNumber,
        email: s.email,
        address: s.address,
        postalCode: s.postalCode,
        city: s.city,
        key: s.key,
        signed: s.signed,
        processKey: proc.key,
        communicationDeliveryType: s.communicationDeliveryType,
        url: this.delivery.signingUrl(proc, s),
      })),
      flowKey: proc.flowKey,
      status: proc.status,
      meta: proc.meta,
      requiresAuth: proc.requiresAuth,
      user: proc.user,
      signInOrder: proc.signInOrder,
      flattenDocument: proc.flattenDocument,
    };
  }

  /** Enriches a SigningProcess with live URLs for the Workbench UI. */
  toWorkbenchView(proc: SigningProcess) {
    return {
      ...proc,
      signees: proc.signees.map((s) => ({
        ...s,
        signingUrl: this.delivery.signingUrl(proc, s),
        downloadUrl: this.delivery.downloadUrl(s),
        taktikalDownloadUrl: this.delivery.taktikalDownloadUrl(proc, s),
        waitingForTurn: this.isWaitingForTurn(proc, s),
      })),
    };
  }

  isWaitingForTurn(proc: SigningProcess, signee: SigneeRecord): boolean {
    if (!proc.signInOrder || signee.signed) return false;
    const index = proc.signees.findIndex((s) => s.key === signee.key);
    return proc.signees.slice(0, index).some((prev) => !prev.signed);
  }

  async createProcess(options: CreateSigningOptions): Promise<SigningProcess> {
    if (!options.pdf.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
      throw new Error("Input buffer is not a valid PDF document");
    }
    if (!options.signees.length) {
      throw new Error("At least one signatory is required");
    }

    const now = new Date();
    const key = newKey("sp");
    const originalSha256 = crypto.createHash("sha256").update(options.pdf).digest("hex");
    const pageCount = await this.renderPages(key, options.pdf);

    const signees: SigneeRecord[] = options.signees.map((s) => ({
      key: newKey("si"),
      name: s.name.trim(),
      email: s.email.trim(),
      phoneNumber: (s.phoneNumber ?? "").trim(),
      ssn: (s.ssn ?? "").trim(),
      address: (s.address ?? "").trim(),
      postalCode: (s.postalCode ?? "").trim(),
      city: (s.city ?? "").trim(),
      reason: (s.reason ?? "Document approval").trim(),
      signatureType: s.signatureType ?? "Electronic",
      hidePersonalCode: Boolean(s.hidePersonalCode),
      language: s.language ?? "En",
      signingMethod: s.signingMethod ?? "phone-eid",
      communicationDeliveryType: s.communicationDeliveryType ?? "Email",
      signed: false,
      viewedAt: null,
      requestedAt: null,
      signedAt: null,
      signatureImageDataUrl: null,
      typedSignature: null,
      downloadToken: newToken(),
    }));

    const proc: SigningProcess = {
      key,
      documentId: options.documentId ?? null,
      status: "Created",
      createdAt: now.toISOString(),
      completedAt: null,
      expireDate: options.expireDate ?? new Date(now.getTime() + 30 * 864e5).toISOString(),
      flowKey: options.flowKey ?? this.config.signingFlowKey,
      user: options.user ?? "workbench@fauxtograph.local",
      senderName: options.senderName ?? options.meta?.companyName ?? "Fauxtograph",
      meta: options.meta ?? {},
      pdfFileName: path.basename(options.pdfFileName || "document.pdf"),
      requiresAuth: Boolean(options.requiresAuth),
      signInOrder: Boolean(options.signInOrder),
      signatureLocation: options.signatureLocation ?? "BottomLastPage",
      flattenDocument: options.flattenDocument ?? true,
      includeEvidencePage: options.includeEvidencePage ?? true,
      applyCryptographicSeal: options.applyCryptographicSeal ?? true,
      consentPrompts:
        options.consentPrompts && options.consentPrompts.length > 0
          ? options.consentPrompts
          : DEFAULT_CONSENT_PROMPTS,
      deliveryChannels:
        options.deliveryChannels && options.deliveryChannels.length > 0
          ? options.deliveryChannels
          : DEFAULT_DELIVERY_CHANNELS,
      pageCount,
      originalSha256,
      signedSha256: null,
      exportPath: null,
      signees,
      deliveries: [],
    };

    this.store.saveProcess(proc);

    // Sync linked workbench document if present.
    if (proc.documentId) {
      const doc = this.store.getDocument(proc.documentId);
      if (doc) {
        doc.status = "SENT";
        doc.signingProcessKey = proc.key;
        doc.updatedAt = now.toISOString();
        this.store.saveDocument(doc);
      }
    }

    // Fire initial invitations (all signees, or only first signee when signInOrder is true).
    const invitees = proc.signInOrder ? [proc.signees[0]] : proc.signees;
    for (const signee of invitees) {
      const attempts = await this.delivery.deliverInvite(proc, signee);
      proc.deliveries.push(...attempts);
    }
    this.store.saveProcess(proc);

    // Fire `Created` (11) webhook asynchronously (don't block API response).
    if (proc.deliveryChannels.includes("webhook")) {
      void this.webhooks.deliverEvent(proc, SIGNING_EVENT.created).catch((err) => {
        console.error("Created webhook failed:", err);
      });
    }

    return proc;
  }

  getProcess(processKey: string): SigningProcess | null {
    return this.store.getProcess(processKey);
  }

  listProcesses(): SigningProcess[] {
    return this.store.listProcesses();
  }

  markViewed(processKey: string, signeeKey: string) {
    const hit = this.store.findSignee(processKey, signeeKey);
    if (!hit) return null;
    if (!hit.signee.viewedAt) {
      hit.signee.viewedAt = new Date().toISOString();
      this.store.saveProcess(hit.proc);
    }
    return hit;
  }

  /**
   * Starts or completes signing for one signatory depending on their signing method:
   * - `phone-eid`: validates phone, returns a 4-digit security control code, schedules auto-approval.
   * - `draw`: stores drawn PNG / typed signature and completes immediately.
   * - `click`: completes immediately.
   */
  async startSign(
    processKey: string,
    signeeKey: string,
    payload: {
      phoneNumber?: string;
      method?: SigningMethod;
      signatureImageDataUrl?: string;
      typedSignature?: string;
      instant?: boolean;
    }
  ): Promise<{
    controlCode?: string;
    signed: boolean;
    completed: boolean;
    confirmMs?: number;
  }> {
    const hit = this.store.findSignee(processKey, signeeKey);
    if (!hit) throw Object.assign(new Error("process_not_found"), { status: 404, code: "process_not_found" });
    const { proc, signee } = hit;

    if (proc.status === "Canceled") {
      throw Object.assign(new Error("process_canceled"), { status: 410, code: "process_canceled" });
    }
    if (new Date(proc.expireDate) < new Date() && !signee.signed) {
      throw Object.assign(new Error("process_expired"), { status: 410, code: "process_expired" });
    }
    if (signee.signed) {
      throw Object.assign(new Error("already_signed"), { status: 409, code: "already_signed" });
    }
    if (this.isWaitingForTurn(proc, signee)) {
      throw Object.assign(new Error("waiting_for_previous_signee"), {
        status: 409,
        code: "waiting_for_previous_signee",
      });
    }

    const method = payload.method ?? signee.signingMethod;
    signee.signingMethod = method;
    signee.requestedAt = new Date().toISOString();

    if (method === "phone-eid") {
      const cleaned = String(payload.phoneNumber ?? signee.phoneNumber ?? "")
        .replace(/[^\d+]/g, "")
        .replace(/^\+?354(?=\d{7}$)/, "");
      const digitsOnly = cleaned.replace(/\D/g, "");
      if (digitsOnly.length < 7 || digitsOnly.length > 15) {
        throw Object.assign(new Error("invalid_phone"), { status: 400, code: "invalid_phone" });
      }
      signee.phoneNumber = cleaned;
      this.store.saveProcess(proc);

      const controlCode = String(crypto.randomInt(0, 10000)).padStart(4, "0");
      this.clearTimer(signee.key);

      if (payload.instant || this.config.signingConfirmMs <= 0) {
        const updated = await this.completeSignee(proc.key, signee.key);
        return { controlCode, signed: true, completed: updated?.status === "Completed" };
      }

      const timer = setTimeout(() => {
        this.completeSignee(proc.key, signee.key).catch((error) =>
          console.error(`Failed to complete signing for ${proc.key}/${signee.key}:`, error)
        );
      }, this.config.signingConfirmMs);
      this.pendingTimers.set(signee.key, timer);

      return {
        controlCode,
        signed: false,
        completed: false,
        confirmMs: this.config.signingConfirmMs,
      };
    }

    if (method === "draw") {
      if (payload.signatureImageDataUrl) {
        if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(payload.signatureImageDataUrl)) {
          throw Object.assign(new Error("invalid_signature_image"), {
            status: 400,
            code: "invalid_signature_image",
          });
        }
        signee.signatureImageDataUrl = payload.signatureImageDataUrl;
      } else if (payload.typedSignature?.trim()) {
        signee.typedSignature = payload.typedSignature.trim().slice(0, 80);
      } else {
        throw Object.assign(new Error("signature_required"), {
          status: 400,
          code: "signature_required",
        });
      }
      this.store.saveProcess(proc);
      const updated = await this.completeSignee(proc.key, signee.key);
      return { signed: true, completed: updated?.status === "Completed" };
    }

    // One-click confirmation
    this.store.saveProcess(proc);
    const updated = await this.completeSignee(proc.key, signee.key);
    return { signed: true, completed: updated?.status === "Completed" };
  }

  /** Immediately approves a pending simulated phone e-ID request without waiting for the timer. */
  async approveNow(processKey: string, signeeKey: string): Promise<SigningProcess | null> {
    this.clearTimer(signeeKey);
    return this.completeSignee(processKey, signeeKey);
  }

  cancelPendingSign(signeeKey: string): void {
    this.clearTimer(signeeKey);
  }

  private clearTimer(signeeKey: string): void {
    const existing = this.pendingTimers.get(signeeKey);
    if (existing) {
      clearTimeout(existing);
      this.pendingTimers.delete(signeeKey);
    }
  }

  /** Marks one signee as signed; if all signees have signed, stamps, seals & delivers the PDF! */
  async completeSignee(processKey: string, signeeKey: string): Promise<SigningProcess | null> {
    this.clearTimer(signeeKey);
    const hit = this.store.findSignee(processKey, signeeKey);
    if (!hit) return null;
    const { proc, signee } = hit;
    if (signee.signed) return proc;

    const now = new Date().toISOString();
    signee.signed = true;
    signee.signedAt = now;
    if (!signee.requestedAt) signee.requestedAt = now;

    const allSigned = proc.signees.every((s) => s.signed);
    if (!allSigned) {
      proc.status = "PartiallySigned";

      // If sign-in-order is enabled, invite the next unsigned signee now.
      if (proc.signInOrder) {
        const nextSignee = proc.signees.find((s) => !s.signed);
        if (nextSignee) {
          const inviteAttempts = await this.delivery.deliverInvite(proc, nextSignee);
          proc.deliveries.push(...inviteAttempts);
        }
      }

      this.store.saveProcess(proc);
      if (proc.documentId) {
        const doc = this.store.getDocument(proc.documentId);
        if (doc) {
          doc.status = "PARTIALLY_SIGNED";
          doc.updatedAt = now;
          this.store.saveDocument(doc);
        }
      }

      if (proc.deliveryChannels.includes("webhook")) {
        await this.webhooks.deliverEvent(proc, SIGNING_EVENT.signedDocument);
      }
      return proc;
    }

    // All signatories have signed: stamp visual signatures, append evidence page, and seal PDF!
    proc.completedAt = now;
    const original = this.store.readProcessFile(proc.key, "original.pdf");
    if (!original) throw new Error(`Missing original.pdf for process ${proc.key}`);

    const signed = await signPdf({
      original,
      process: proc,
      certDir: this.store.certsDir,
      timeZone: this.config.signingTimezone,
    });

    this.store.writeProcessFile(proc.key, "signed.pdf", signed);
    proc.status = "Completed";
    proc.signedSha256 = crypto.createHash("sha256").update(signed).digest("hex");

    // Sync linked workbench document with signed PDF.
    if (proc.documentId) {
      const doc = this.store.getDocument(proc.documentId);
      if (doc) {
        this.store.writeDocFile(doc.id, "signed.pdf", signed);
        doc.status = "SIGNED";
        doc.updatedAt = now;
        this.store.saveDocument(doc);
      }
    }

    // Deliver the final signed PDF across all configured delivery channels!
    const { attempts, exportPath } = await this.delivery.deliverCompleted(proc, signed, {
      phase: "completed",
    });
    proc.deliveries.push(...attempts);
    if (exportPath) proc.exportPath = exportPath;
    this.store.saveProcess(proc);

    return proc;
  }

  /** Cancels an active signing process, firing the Canceled webhook and reopening any linked draft. */
  async cancelProcess(processKey: string): Promise<SigningProcess | null> {
    const proc = this.store.getProcess(processKey);
    if (!proc) return null;
    if (proc.status === "Completed") {
      throw Object.assign(new Error("Cannot cancel a completed signing process"), { status: 409 });
    }
    for (const s of proc.signees) this.clearTimer(s.key);
    proc.status = "Canceled";
    this.store.saveProcess(proc);

    if (proc.documentId) {
      const doc = this.store.getDocument(proc.documentId);
      if (doc && doc.status !== "SIGNED") {
        doc.status = "DRAFT";
        doc.signingProcessKey = null;
        doc.updatedAt = new Date().toISOString();
        this.store.saveDocument(doc);
      }
    }

    if (proc.deliveryChannels.includes("webhook")) {
      await this.webhooks.deliverEvent(proc, SIGNING_EVENT.canceled);
    }
    return proc;
  }

  /** Re-delivers a completed signed PDF via selected channels or to one specific signatory. */
  async redeliver(
    processKey: string,
    options: { channels?: DeliveryChannel[]; signeeKey?: string } = {}
  ): Promise<SigningProcess> {
    const proc = this.store.getProcess(processKey);
    if (!proc) throw Object.assign(new Error("Signing process not found"), { status: 404 });
    if (proc.status !== "Completed") {
      throw Object.assign(new Error("Document is not yet fully signed"), { status: 409 });
    }
    const signed = this.store.readProcessFile(proc.key, "signed.pdf");
    if (!signed) throw Object.assign(new Error("Signed PDF missing"), { status: 500 });

    const { attempts, exportPath } = await this.delivery.deliverCompleted(proc, signed, {
      phase: "manual-resend",
      channels: options.channels,
      onlySigneeKey: options.signeeKey,
    });
    proc.deliveries.push(...attempts);
    if (exportPath) proc.exportPath = exportPath;
    this.store.saveProcess(proc);
    return proc;
  }

  verifySeal(processKey: string) {
    const signed = this.store.readProcessFile(processKey, "signed.pdf");
    if (!signed) return null;
    return verifyPdfSeal(signed, this.store.certsDir);
  }

  getPagePng(processKey: string, pageNumber: number): Buffer | null {
    return this.store.readProcessFile(processKey, `p${pageNumber}.png`);
  }

  getSignedPdf(processKey: string): Buffer | null {
    return this.store.readProcessFile(processKey, "signed.pdf");
  }

  getOriginalPdf(processKey: string): Buffer | null {
    return this.store.readProcessFile(processKey, "original.pdf");
  }
}
