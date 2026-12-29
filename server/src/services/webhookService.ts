import crypto from "node:crypto";
import type { AppConfig } from "../config.js";
import type { DataStore } from "../store.js";
import type {
  SigningProcess,
  WebhookDeliveryRecord,
  WebhookEndpoint,
  WebhookSinkEntry,
} from "../types.js";

const MAX_WEBHOOK_AGE_SECONDS = 5 * 60;

export const SIGNING_EVENT = {
  signedDocument: 1,
  allSigned: 2,
  canceled: 5,
  expired: 6,
  created: 11,
} as const;

export const SIGNING_EVENT_NAMES: Record<number, string> = {
  1: "SignedDocument",
  2: "AllSigned",
  5: "Canceled",
  6: "Expired",
  11: "Created",
};

/** Computes the Standard Webhooks v1 HMAC-SHA256 signature header value. */
export function signWebhook(
  id: string,
  timestamp: string,
  rawBody: Buffer | string,
  secret: string
): string {
  const mac = crypto
    .createHmac("sha256", secret)
    .update(`${id}.${timestamp}.`)
    .update(rawBody)
    .digest("base64");
  return `v1,${mac}`;
}

const readHeader = (headers: Record<string, unknown>, name: string): string => {
  const value = headers[name] ?? headers[name.toLowerCase()];
  return typeof value === "string" ? value : Array.isArray(value) ? String(value[0] ?? "") : "";
};

/**
 * Verifies a Standard Webhooks HMAC-SHA256 signature (`webhook-id`, `webhook-timestamp`,
 * `webhook-signature`) over the raw request body bytes within a 5-minute replay window.
 */
export function isValidWebhook(
  headers: Record<string, unknown>,
  body: Buffer,
  secret: string,
  now = Date.now()
): boolean {
  const id = readHeader(headers, "webhook-id");
  const timestamp = readHeader(headers, "webhook-timestamp");
  if (!id || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > MAX_WEBHOOK_AGE_SECONDS) return false;

  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${id}.${timestamp}.`)
    .update(body)
    .digest();

  return readHeader(headers, "webhook-signature")
    .split(" ")
    .filter((entry) => entry.startsWith("v1,"))
    .some((entry) => {
      const given = Buffer.from(entry.slice(3), "base64");
      return given.length === expected.length && crypto.timingSafeEqual(given, expected);
    });
}

export class WebhookService {
  constructor(
    private readonly store: DataStore,
    private readonly config: AppConfig
  ) {}

  /** Returns all active webhook endpoints (configured in UI + optional env default). */
  listEndpoints(): WebhookEndpoint[] {
    const saved = this.store.listWebhookEndpoints();
    const list = [...saved];
    if (
      this.config.defaultWebhookUrl &&
      !list.some((ep) => ep.url === this.config.defaultWebhookUrl)
    ) {
      list.unshift({
        id: "env_default",
        name: "Environment Default (SIGNING_WEBHOOK_URL)",
        url: this.config.defaultWebhookUrl,
        secret: this.config.webhookSignatureKey,
        enabled: true,
        createdAt: new Date(0).toISOString(),
        builtin: true,
      });
    }
    return list;
  }

  addEndpoint(input: { name: string; url: string; secret?: string; enabled?: boolean }): WebhookEndpoint {
    const endpoint: WebhookEndpoint = {
      id: `wh_${crypto.randomBytes(6).toString("hex")}`,
      name: input.name.trim() || "Webhook Endpoint",
      url: input.url.trim(),
      secret: input.secret?.trim() || this.config.webhookSignatureKey,
      enabled: input.enabled ?? true,
      createdAt: new Date().toISOString(),
    };
    const existing = this.store.listWebhookEndpoints();
    existing.push(endpoint);
    this.store.saveWebhookEndpoints(existing);
    return endpoint;
  }

  updateEndpoint(
    id: string,
    patch: Partial<Pick<WebhookEndpoint, "name" | "url" | "secret" | "enabled">>
  ): WebhookEndpoint | null {
    const existing = this.store.listWebhookEndpoints();
    const idx = existing.findIndex((e) => e.id === id);
    if (idx < 0) return null;
    existing[idx] = { ...existing[idx], ...patch };
    this.store.saveWebhookEndpoints(existing);
    return existing[idx];
  }

  deleteEndpoint(id: string): boolean {
    const existing = this.store.listWebhookEndpoints();
    const next = existing.filter((e) => e.id !== id);
    if (next.length === existing.length) return false;
    this.store.saveWebhookEndpoints(next);
    return true;
  }

  listDeliveries(): WebhookDeliveryRecord[] {
    return this.store.listWebhookDeliveries();
  }

  listSinkEntries(): WebhookSinkEntry[] {
    return this.store.listWebhookSinkEntries();
  }

  clearSink(): void {
    this.store.clearWebhookSink();
  }

  /** Handles requests to the built-in local webhook test sink (`/api/webhooks/sink`). */
  recordSinkHit(headers: Record<string, unknown>, rawBody: Buffer): WebhookSinkEntry {
    const webhookId = readHeader(headers, "webhook-id");
    const webhookTimestamp = readHeader(headers, "webhook-timestamp");
    const webhookSignature = readHeader(headers, "webhook-signature");

    // Check against the global key OR any configured endpoint secret.
    const secrets = new Set<string>([
      this.config.webhookSignatureKey,
      ...this.listEndpoints().map((e) => e.secret),
    ]);
    const signatureValid = [...secrets].some((secret) =>
      isValidWebhook(headers, rawBody, secret)
    );

    let eventType: number | null = null;
    let processKey: string | null = null;
    let hasSignedDocument = false;
    let bodyPreview = rawBody.toString("utf8").slice(0, 1200);
    try {
      const parsed = JSON.parse(rawBody.toString("utf8")) as {
        EventData?: {
          EventType?: number;
          ProcessKey?: string;
          SignedDocument?: string | null;
        };
      };
      eventType = parsed.EventData?.EventType ?? null;
      processKey = parsed.EventData?.ProcessKey ?? null;
      hasSignedDocument = Boolean(parsed.EventData?.SignedDocument);
      // Avoid storing multi-MB base64 strings inside sink preview JSON.
      if (parsed.EventData?.SignedDocument) {
        const redacted = {
          ...parsed,
          EventData: {
            ...parsed.EventData,
            SignedDocument: `<base64 PDF, ${parsed.EventData.SignedDocument.length} chars>`,
          },
        };
        bodyPreview = JSON.stringify(redacted, null, 2);
      }
    } catch {
      // Keep raw preview for non-JSON payloads.
    }

    const entry: WebhookSinkEntry = {
      id: `sink_${crypto.randomBytes(6).toString("hex")}`,
      receivedAt: new Date().toISOString(),
      webhookId,
      webhookTimestamp,
      webhookSignature,
      signatureValid,
      eventType,
      processKey,
      bodyPreview,
      hasSignedDocument,
    };
    this.store.appendWebhookSinkEntry(entry);
    return entry;
  }

  /** Builds a Taktikal-compatible Standard Webhooks event payload. */
  buildEventPayload(
    proc: SigningProcess,
    eventType: number,
    signedPdf?: Buffer | null,
    publicUrl = this.config.publicUrl
  ) {
    const id = crypto.randomUUID();
    const lastSignee = proc.signees[proc.signees.length - 1];
    const downloadUrl =
      signedPdf && lastSignee ? `${publicUrl}/${proc.key}/${lastSignee.key}.pdf` : null;

    const payload = {
      Id: id,
      EventData: {
        ProcessKey: proc.key,
        CompanyKey: this.config.signingCompanyKey,
        FlowKey: proc.flowKey,
        FlowName: "Fauxtograph Signing",
        EventType: eventType,
        Meta: proc.meta,
        Signees: proc.signees.map((s) => ({
          Name: s.name,
          Ssn: s.ssn,
          PhoneNumber: s.phoneNumber,
          Email: s.email,
          Address: s.address,
          City: s.city,
          Key: s.key,
          Signed: s.signed,
          SignedAt: s.signedAt ?? null,
          ProcessKey: proc.key,
          CommunicationDeliveryType: s.communicationDeliveryType,
        })),
        SignedDocument: signedPdf ? signedPdf.toString("base64") : null,
        SignedDocumentDownloadUrl: downloadUrl,
        AttachmentReferences: [],
      },
    };
    return { id, body: JSON.stringify(payload), downloadUrl };
  }

  /** Delivers a signed webhook event to all enabled endpoints (with Taktikal retry semantics). */
  async deliverEvent(
    proc: SigningProcess,
    eventType: number,
    signedPdf?: Buffer | null,
    options: { maxAttempts?: number; retryDelayMs?: number; onlyEndpointId?: string } = {}
  ): Promise<WebhookDeliveryRecord[]> {
    const endpoints = this.listEndpoints().filter(
      (ep) => ep.enabled && (!options.onlyEndpointId || ep.id === options.onlyEndpointId)
    );
    if (endpoints.length === 0) return [];

    const maxAttempts = options.maxAttempts ?? 3;
    const retryDelayMs = options.retryDelayMs ?? 1200;
    const records: WebhookDeliveryRecord[] = [];

    for (const endpoint of endpoints) {
      const { id, body, downloadUrl } = this.buildEventPayload(proc, eventType, signedPdf);
      let attempts = 0;
      let statusCode: number | null = null;
      let success = false;
      let responsePreview = "";
      let lastTimestamp = "";
      let lastSignature = "";

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        attempts = attempt;
        lastTimestamp = String(Math.floor(Date.now() / 1000));
        lastSignature = signWebhook(id, lastTimestamp, body, endpoint.secret);
        try {
          const res = await fetch(endpoint.url, {
            method: "POST",
            body,
            headers: {
              "Content-Type": "application/json",
              "User-Agent": "Fauxtograph-Webhooks/1.0",
              "webhook-id": id,
              "webhook-timestamp": lastTimestamp,
              "webhook-signature": lastSignature,
            },
            signal: AbortSignal.timeout(10_000),
          });
          statusCode = res.status;
          responsePreview = (await res.text().catch(() => "")).slice(0, 300);
          if (res.status === 200) {
            success = true;
            break;
          }
          // 406 tells the signing service not to retry.
          if (res.status === 406) {
            break;
          }
        } catch (error) {
          responsePreview = error instanceof Error ? error.message : String(error);
        }
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, retryDelayMs));
        }
      }

      const record: WebhookDeliveryRecord = {
        id: `whd_${crypto.randomBytes(6).toString("hex")}`,
        endpointId: endpoint.id,
        endpointName: endpoint.name,
        url: endpoint.url,
        processKey: proc.key,
        eventType,
        eventName: SIGNING_EVENT_NAMES[eventType] ?? `Event(${eventType})`,
        timestamp: new Date().toISOString(),
        webhookId: id,
        webhookTimestamp: lastTimestamp,
        webhookSignature: lastSignature,
        attempts,
        statusCode,
        success,
        responsePreview,
        payloadSummary: {
          processKey: proc.key,
          eventType,
          signeesCount: proc.signees.length,
          hasSignedDocument: Boolean(signedPdf),
          downloadUrl,
        },
      };
      this.store.appendWebhookDelivery(record);
      records.push(record);
    }

    return records;
  }
}
