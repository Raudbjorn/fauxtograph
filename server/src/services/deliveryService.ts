import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import nodemailer from "nodemailer";
import QRCode from "qrcode";
import type { AppConfig } from "../config.js";
import type { DataStore } from "../store.js";
import type {
  DeliveryAttempt,
  DeliveryChannel,
  SigningProcess,
  SigneeRecord,
} from "../types.js";
import { buildInviteEmail, buildSignedCopyEmail, InboxService } from "./inboxService.js";
import { SIGNING_EVENT, WebhookService } from "./webhookService.js";

function makeAttempt(
  phase: DeliveryAttempt["phase"],
  channel: DeliveryChannel,
  recipient: string,
  status: DeliveryAttempt["status"],
  detail: string
): DeliveryAttempt {
  return {
    id: `dlv_${crypto.randomBytes(6).toString("hex")}`,
    timestamp: new Date().toISOString(),
    phase,
    channel,
    recipient,
    status,
    detail,
  };
}

export class DeliveryService {
  private readonly transporter: nodemailer.Transporter | null;

  constructor(
    private readonly store: DataStore,
    private readonly config: AppConfig,
    private readonly inbox: InboxService,
    private readonly webhooks: WebhookService
  ) {
    if (config.smtp) {
      this.transporter = nodemailer.createTransport({
        host: config.smtp.host,
        port: config.smtp.port,
        secure: config.smtp.secure,
        auth: config.smtp.user
          ? { user: config.smtp.user, pass: config.smtp.pass ?? "" }
          : undefined,
      });
    } else {
      this.transporter = null;
    }
  }

  signingUrl(proc: SigningProcess, signee: SigneeRecord): string {
    return `${this.config.publicUrl}/s/${proc.key}/${signee.key}`;
  }

  downloadUrl(signee: SigneeRecord): string {
    return `${this.config.publicUrl}/api/downloads/${signee.downloadToken}`;
  }

  taktikalDownloadUrl(proc: SigningProcess, signee: SigneeRecord): string {
    return `${this.config.publicUrl}/${proc.key}/${signee.key}.pdf`;
  }

  async generateQrSvg(url: string): Promise<string> {
    return QRCode.toString(url, {
      type: "svg",
      margin: 1,
      width: 220,
      color: { dark: "#0f172a", light: "#ffffff" },
    });
  }

  /** Sends invitation notifications to a signatory across enabled channels. */
  async deliverInvite(proc: SigningProcess, signee: SigneeRecord): Promise<DeliveryAttempt[]> {
    const attempts: DeliveryAttempt[] = [];
    const url = this.signingUrl(proc, signee);
    const channels = new Set(proc.deliveryChannels);
    const wantsEmail =
      signee.communicationDeliveryType === "Email" || channels.has("inbox") || channels.has("smtp");

    if (wantsEmail && channels.has("inbox")) {
      const email = buildInviteEmail({ proc, signee, signingUrl: url });
      const msg = this.inbox.addMessage({
        from: {
          email: "signing@fauxtograph.local",
          name: proc.senderName || "Fauxtograph Signing",
        },
        to: [{ email: signee.email, name: signee.name }],
        subject: email.subject,
        html: email.html,
        text: email.text,
        meta: { processKey: proc.key, signeeKey: signee.key, kind: "invite" },
      });
      attempts.push(makeAttempt("invite", "inbox", signee.email, "sent", `Mock inbox message ${msg.id}`));
    }

    if (wantsEmail && channels.has("smtp")) {
      if (this.transporter && this.config.smtp) {
        try {
          const email = buildInviteEmail({ proc, signee, signingUrl: url });
          const info = await this.transporter.sendMail({
            from: this.config.smtp.from,
            to: signee.name ? `"${signee.name}" <${signee.email}>` : signee.email,
            subject: email.subject,
            text: email.text,
            html: email.html,
          });
          attempts.push(makeAttempt("invite", "smtp", signee.email, "sent", `SMTP message ${info.messageId}`));
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          attempts.push(makeAttempt("invite", "smtp", signee.email, "failed", msg));
        }
      } else {
        attempts.push(
          makeAttempt("invite", "smtp", signee.email, "skipped", "SMTP_HOST is not configured")
        );
      }
    }

    if (channels.has("direct-link")) {
      attempts.push(makeAttempt("invite", "direct-link", signee.email, "sent", url));
    }

    return attempts;
  }

  /**
   * Distributes the completed, sealed PDF to every signatory and external integration
   * across all enabled delivery mechanisms.
   */
  async deliverCompleted(
    proc: SigningProcess,
    signedPdf: Buffer,
    options: {
      phase?: "completed" | "manual-resend";
      channels?: DeliveryChannel[];
      onlySigneeKey?: string;
    } = {}
  ): Promise<{ attempts: DeliveryAttempt[]; exportPath: string | null }> {
    const phase = options.phase ?? "completed";
    const channels = new Set<DeliveryChannel>(options.channels ?? proc.deliveryChannels);
    const targetSignees = options.onlySigneeKey
      ? proc.signees.filter((s) => s.key === options.onlySigneeKey)
      : proc.signees;

    const attempts: DeliveryAttempt[] = [];
    let exportPath: string | null = proc.exportPath;

    // 1. Built-in local mock inbox (with signed PDF attached)
    if (channels.has("inbox")) {
      for (const signee of targetSignees) {
        const dlUrl = this.downloadUrl(signee);
        const email = buildSignedCopyEmail({ proc, signee, downloadUrl: dlUrl });
        const msg = this.inbox.addMessage({
          from: {
            email: "signing@fauxtograph.local",
            name: proc.senderName || "Fauxtograph Signing",
          },
          to: [{ email: signee.email, name: signee.name }],
          subject: email.subject,
          html: email.html,
          text: email.text,
          attachments: [
            {
              filename: proc.pdfFileName,
              type: "application/pdf",
              content: signedPdf.toString("base64"),
            },
          ],
          meta: { processKey: proc.key, signeeKey: signee.key, kind: "signed-copy" },
        });
        attempts.push(
          makeAttempt(phase, "inbox", signee.email, "sent", `Mock inbox message ${msg.id} (PDF attached)`)
        );
      }
    }

    // 2. Direct tokenized download links & QR codes
    if (channels.has("direct-link")) {
      for (const signee of targetSignees) {
        attempts.push(
          makeAttempt(phase, "direct-link", signee.email, "sent", this.downloadUrl(signee))
        );
      }
    }

    // 3. Optional real SMTP email with PDF attachment
    if (channels.has("smtp")) {
      for (const signee of targetSignees) {
        if (!this.transporter || !this.config.smtp) {
          attempts.push(
            makeAttempt(phase, "smtp", signee.email, "skipped", "SMTP_HOST is not configured")
          );
          continue;
        }
        try {
          const dlUrl = this.downloadUrl(signee);
          const email = buildSignedCopyEmail({ proc, signee, downloadUrl: dlUrl });
          const info = await this.transporter.sendMail({
            from: this.config.smtp.from,
            to: signee.name ? `"${signee.name}" <${signee.email}>` : signee.email,
            subject: email.subject,
            text: email.text,
            html: email.html,
            attachments: [
              {
                filename: proc.pdfFileName,
                content: signedPdf,
                contentType: "application/pdf",
              },
            ],
          });
          attempts.push(makeAttempt(phase, "smtp", signee.email, "sent", `SMTP message ${info.messageId}`));
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          attempts.push(makeAttempt(phase, "smtp", signee.email, "failed", msg));
        }
      }
    }

    // 4. Local output directory export (PDF + JSON audit sidecar)
    if (channels.has("export-dir") && this.config.exportEnabled && !options.onlySigneeKey) {
      try {
        fs.mkdirSync(this.store.exportsDir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
        const safeStem = path
          .basename(proc.pdfFileName, ".pdf")
          .replace(/[^a-zA-Z0-9._-]+/g, "_")
          .slice(0, 60);
        const baseName = `${stamp}_${safeStem}_${proc.key.slice(0, 10)}`;
        const pdfOut = path.join(this.store.exportsDir, `${baseName}.pdf`);
        const auditOut = path.join(this.store.exportsDir, `${baseName}.audit.json`);
        fs.writeFileSync(pdfOut, signedPdf);
        fs.writeFileSync(
          auditOut,
          JSON.stringify(
            {
              processKey: proc.key,
              documentId: proc.documentId,
              fileName: proc.pdfFileName,
              senderName: proc.senderName,
              createdAt: proc.createdAt,
              completedAt: proc.completedAt,
              originalSha256: proc.originalSha256,
              signedSha256: proc.signedSha256,
              cryptographicallySealed: proc.applyCryptographicSeal,
              signees: proc.signees.map((s) => ({
                name: s.name,
                email: s.email,
                phoneNumber: s.phoneNumber,
                signingMethod: s.signingMethod,
                viewedAt: s.viewedAt,
                requestedAt: s.requestedAt,
                signedAt: s.signedAt,
              })),
            },
            null,
            2
          ),
          "utf8"
        );
        exportPath = pdfOut;
        attempts.push(makeAttempt(phase, "export-dir", pdfOut, "sent", `Exported PDF + audit JSON`));
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        attempts.push(makeAttempt(phase, "export-dir", this.store.exportsDir, "failed", msg));
      }
    }

    // 5. Signed Standard Webhooks (HMAC-SHA256)
    if (channels.has("webhook") && !options.onlySigneeKey) {
      const records = await this.webhooks.deliverEvent(proc, SIGNING_EVENT.allSigned, signedPdf);
      if (records.length === 0) {
        attempts.push(
          makeAttempt(phase, "webhook", "webhooks", "skipped", "No enabled webhook endpoints configured")
        );
      } else {
        for (const r of records) {
          attempts.push(
            makeAttempt(
              phase,
              "webhook",
              r.url,
              r.success ? "sent" : "failed",
              `HTTP ${r.statusCode ?? "ERR"} (${r.attempts} attempt${r.attempts === 1 ? "" : "s"})`
            )
          );
        }
      }
    }

    return { attempts, exportPath };
  }
}
