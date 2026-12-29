import crypto from "node:crypto";
import type { DataStore } from "../store.js";
import type { InboxAttachment, InboxMessage, SigningProcess, SigneeRecord } from "../types.js";

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};
const esc = (s: string) => String(s ?? "").replace(/[&<>"]/g, (c) => ENTITIES[c]);

export class InboxService {
  constructor(private readonly store: DataStore) {}

  addMessage(input: {
    from: { email: string; name?: string };
    to: { email: string; name?: string }[];
    subject: string;
    html?: string;
    text?: string;
    attachments?: InboxAttachment[];
    meta?: Record<string, string>;
  }): InboxMessage {
    const msg: InboxMessage = {
      id: `ml_${crypto.randomBytes(8).toString("hex")}`,
      datetime: new Date().toISOString(),
      from: input.from,
      to: input.to,
      subject: input.subject,
      html: input.html,
      text: input.text,
      attachments: input.attachments ?? [],
      meta: input.meta,
    };
    this.store.saveInboxMessage(msg);
    return msg;
  }

  /** Accepts SendGrid v3 `/v3/mail/send` JSON payloads for drop-in mock compatibility. */
  recordSendGridPayload(body: Record<string, unknown>): InboxMessage[] {
    const personalizations = Array.isArray(body.personalizations)
      ? (body.personalizations as Record<string, unknown>[])
      : [];
    const from = (body.from as { email?: string; name?: string } | undefined) ?? {
      email: "noreply@fauxtograph.local",
      name: "Fauxtograph",
    };
    const subject = String(body.subject ?? "(No subject)");
    const content = Array.isArray(body.content)
      ? (body.content as { type?: string; value?: string }[])
      : [];
    const html = content.find((c) => c.type === "text/html")?.value;
    const text = content.find((c) => c.type === "text/plain")?.value;
    const attachments: InboxAttachment[] = Array.isArray(body.attachments)
      ? (body.attachments as Record<string, unknown>[]).map((a) => ({
          filename: String(a.filename ?? "attachment.bin"),
          type: String(a.type ?? "application/octet-stream"),
          content: String(a.content ?? ""),
        }))
      : [];

    const created: InboxMessage[] = [];
    for (const p of personalizations) {
      const to = Array.isArray(p.to)
        ? (p.to as { email: string; name?: string }[])
        : [];
      if (to.length === 0) continue;
      created.push(
        this.addMessage({
          from: { email: from.email ?? "noreply@fauxtograph.local", name: from.name },
          to,
          subject: String(p.subject ?? subject),
          html,
          text,
          attachments,
        })
      );
    }
    return created;
  }

  listMessages(): InboxMessage[] {
    return this.store.listInboxMessages();
  }

  getMessage(id: string): InboxMessage | null {
    return this.store.getInboxMessage(id);
  }

  clear(): void {
    this.store.clearInbox();
  }
}

export function buildInviteEmail(params: {
  proc: SigningProcess;
  signee: SigneeRecord;
  signingUrl: string;
}): { subject: string; html: string; text: string } {
  const { proc, signee, signingUrl } = params;
  const sender = proc.senderName || proc.user || "Fauxtograph";
  const firstName = signee.name.split(" ")[0] || signee.name;
  const expires = new Date(proc.expireDate).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

  const subject = `Signature requested: ${proc.pdfFileName} (from ${sender})`;
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:580px;margin:0 auto;padding:28px;color:#1e293b">
  <div style="border-bottom:3px solid #2e7e58;padding-bottom:14px;margin-bottom:22px">
    <strong style="color:#2e7e58;letter-spacing:0.06em;font-size:13px">FAUXTOGRAPH SIGNING</strong>
  </div>
  <h2 style="margin:0 0 12px;color:#0f172a;font-size:22px">Hello ${esc(firstName)},</h2>
  <p style="line-height:1.6;margin:0 0 16px"><strong>${esc(sender)}</strong> has sent you the document <strong>${esc(proc.pdfFileName)}</strong> for electronic signature.</p>
  <p style="margin:26px 0">
    <a href="${esc(signingUrl)}" style="display:inline-block;background:#2e7e58;color:#ffffff;padding:13px 26px;border-radius:6px;text-decoration:none;font-weight:600">Review &amp; Sign Document</a>
  </p>
  <p style="color:#64748b;font-size:13px;line-height:1.5">
    This signing link expires on ${esc(expires)}.<br/>
    Direct link: <a href="${esc(signingUrl)}" style="color:#2e7e58">${esc(signingUrl)}</a>
  </p>
</div>`;

  const text = [
    `Hello ${firstName},`,
    "",
    `${sender} has sent you "${proc.pdfFileName}" for electronic signature.`,
    "",
    `Review and sign here: ${signingUrl}`,
    `Expires: ${expires}`,
  ].join("\n");

  return { subject, html, text };
}

export function buildSignedCopyEmail(params: {
  proc: SigningProcess;
  signee: SigneeRecord;
  downloadUrl: string;
}): { subject: string; html: string; text: string } {
  const { proc, signee, downloadUrl } = params;
  const sender = proc.senderName || proc.user || "Fauxtograph";
  const firstName = signee.name.split(" ")[0] || signee.name;
  const signeeList = proc.signees
    .map(
      (s) =>
        `<li><strong>${esc(s.name)}</strong> (${esc(s.email)}) — signed ${esc(s.signedAt ?? "")}</li>`
    )
    .join("");

  const subject = `Signed copy: ${proc.pdfFileName}`;
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:580px;margin:0 auto;padding:28px;color:#1e293b">
  <div style="border-bottom:3px solid #2e7e58;padding-bottom:14px;margin-bottom:22px">
    <strong style="color:#2e7e58;letter-spacing:0.06em;font-size:13px">FAUXTOGRAPH SIGNING — COMPLETED</strong>
  </div>
  <h2 style="margin:0 0 12px;color:#0f172a;font-size:22px">Hello ${esc(firstName)},</h2>
  <p style="line-height:1.6;margin:0 0 14px">All parties have completed signing <strong>${esc(proc.pdfFileName)}</strong> (sent by ${esc(sender)}). The signed and sealed PDF is attached to this email.</p>
  <ul style="padding-left:20px;color:#334155;font-size:14px;line-height:1.6">${signeeList}</ul>
  <p style="margin:24px 0">
    <a href="${esc(downloadUrl)}" style="display:inline-block;background:#2e7e58;color:#ffffff;padding:12px 24px;border-radius:6px;text-decoration:none;font-weight:600">Download Signed PDF</a>
  </p>
  <p style="color:#64748b;font-size:12px;font-family:monospace">
    Process Key: ${esc(proc.key)}<br/>
    Signed SHA-256: ${esc(proc.signedSha256 ?? "")}
  </p>
</div>`;

  const text = [
    `Hello ${firstName},`,
    "",
    `All parties have completed signing "${proc.pdfFileName}" (sent by ${sender}).`,
    `The signed PDF is attached and also available at: ${downloadUrl}`,
    "",
    `Process Key: ${proc.key}`,
    `Signed SHA-256: ${proc.signedSha256 ?? ""}`,
  ].join("\n");

  return { subject, html, text };
}
