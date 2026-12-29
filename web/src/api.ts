import type {
  DeliveryChannel,
  DocumentRecord,
  HealthResponse,
  InboxMessage,
  SealVerificationResult,
  SignatureLocation,
  SigneePortalData,
  SigningMethod,
  SigningProcessView,
  TemplateDefinition,
  WebhookDeliveryRecord,
  WebhookEndpoint,
  WebhookSinkEntry,
} from "./types";

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`) as Error & {
      status?: number;
      code?: string;
    };
    err.status = res.status;
    err.code = data.error;
    throw err;
  }
  return data as T;
}

export const api = {
  health: () => json<HealthResponse>("/api/health"),

  // Templates & Documents
  listTemplates: () => json<{ templates: TemplateDefinition[] }>("/api/templates"),
  listDocuments: () => json<{ documents: DocumentRecord[] }>("/api/documents"),
  getDocument: (id: string) =>
    json<{
      document: DocumentRecord;
      signingProcess: SigningProcessView | null;
      seal: SealVerificationResult | null;
    }>(`/api/documents/${encodeURIComponent(id)}`),
  createFromTemplate: (body: {
    templateId: string;
    title?: string;
    senderName?: string;
    blanks?: Record<string, string>;
  }) =>
    json<{ document: DocumentRecord }>("/api/documents/from-template", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  uploadDocument: (file: File, meta?: { title?: string; senderName?: string }) => {
    const form = new FormData();
    form.append("file", file);
    if (meta?.title) form.append("title", meta.title);
    if (meta?.senderName) form.append("senderName", meta.senderName);
    return json<{ document: DocumentRecord }>("/api/documents/upload", {
      method: "POST",
      body: form,
    });
  },
  updateDocument: (
    id: string,
    patch: { title?: string; senderName?: string; blanks?: Record<string, string> }
  ) =>
    json<{ document: DocumentRecord }>(`/api/documents/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }),
  deleteDocument: (id: string) =>
    json<void>(`/api/documents/${encodeURIComponent(id)}`, { method: "DELETE" }),
  restoreDocument: (id: string) =>
    json<{ document: DocumentRecord }>(`/api/documents/${encodeURIComponent(id)}/restore`, {
      method: "POST",
    }),
  openEditor: (id: string, editorName?: string) =>
    json<{ url: string; accessToken: string; expiresAt: number }>(
      `/api/documents/${encodeURIComponent(id)}/editor`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ editorName }),
      }
    ),
  fetchDocumentPdf: async (id: string, version: string): Promise<Blob> => {
    const res = await fetch(
      `/api/documents/${encodeURIComponent(id)}/pdf?v=${encodeURIComponent(version)}`
    );
    if (!res.ok) throw new Error(`Failed to load PDF (${res.status})`);
    return res.blob();
  },
  sendForSigning: (
    id: string,
    body: {
      senderName?: string;
      signInOrder?: boolean;
      signatureLocation?: SignatureLocation;
      includeEvidencePage?: boolean;
      applyCryptographicSeal?: boolean;
      consentPrompts?: string[];
      deliveryChannels?: DeliveryChannel[];
      expireDays?: number;
      signees: {
        name: string;
        email: string;
        phoneNumber?: string;
        ssn?: string;
        reason?: string;
        hidePersonalCode?: boolean;
        signingMethod?: SigningMethod;
        communicationDeliveryType?: "Email" | "None";
      }[];
    }
  ) =>
    json<{ document: DocumentRecord; signingProcess: SigningProcessView }>(
      `/api/documents/${encodeURIComponent(id)}/send`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    ),

  // Signing Processes
  listProcesses: () => json<{ processes: SigningProcessView[] }>("/api/signing"),
  getProcess: (processKey: string) =>
    json<{ process: SigningProcessView; seal: SealVerificationResult | null }>(
      `/api/signing/${encodeURIComponent(processKey)}`
    ),
  cancelProcess: (processKey: string) =>
    json<{ process: SigningProcessView }>(
      `/api/signing/${encodeURIComponent(processKey)}/cancel`,
      { method: "POST" }
    ),
  redeliverProcess: (
    processKey: string,
    body: { channels?: DeliveryChannel[]; signeeKey?: string }
  ) =>
    json<{ process: SigningProcessView }>(
      `/api/signing/${encodeURIComponent(processKey)}/redeliver`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    ),
  fetchProcessPdf: async (processKey: string, signed: boolean): Promise<Blob> => {
    const res = await fetch(
      `/api/signing/${encodeURIComponent(processKey)}/${signed ? "signed" : "original"}.pdf?t=${Date.now()}`
    );
    if (!res.ok) throw new Error(`Failed to load PDF (${res.status})`);
    return res.blob();
  },

  // Signatory Portal (`/s/:processKey/:signeeKey/*`)
  getSigneeData: (processKey: string, signeeKey: string) =>
    json<SigneePortalData>(`/s/${processKey}/${signeeKey}/data`),
  getSigneeStatus: (processKey: string, signeeKey: string) =>
    json<{
      signed: boolean;
      signedAt: string | null;
      completed: boolean;
      status: string;
      signedCount: number;
      totalSignees: number;
    }>(`/s/${processKey}/${signeeKey}/status`),
  startSign: (
    processKey: string,
    signeeKey: string,
    body: {
      phoneNumber?: string;
      method?: SigningMethod;
      signatureImageDataUrl?: string;
      typedSignature?: string;
      instant?: boolean;
    }
  ) =>
    json<{ controlCode?: string; signed: boolean; completed: boolean; confirmMs?: number }>(
      `/s/${processKey}/${signeeKey}/sign`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    ),
  approveSignNow: (processKey: string, signeeKey: string) =>
    json<{ signed: boolean; completed: boolean }>(`/s/${processKey}/${signeeKey}/approve`, {
      method: "POST",
    }),
  cancelSign: (processKey: string, signeeKey: string) =>
    json<{ ok: boolean }>(`/s/${processKey}/${signeeKey}/cancel`, { method: "POST" }),

  // Mock Inbox
  listInbox: () => json<{ messages: InboxMessage[] }>("/api/inbox"),
  clearInbox: () => json<void>("/api/inbox", { method: "DELETE" }),

  // Webhooks
  listWebhookEndpoints: () => json<{ endpoints: WebhookEndpoint[] }>("/api/webhooks/endpoints"),
  addWebhookEndpoint: (body: { name: string; url: string; secret?: string; enabled?: boolean }) =>
    json<{ endpoint: WebhookEndpoint }>("/api/webhooks/endpoints", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  updateWebhookEndpoint: (
    id: string,
    patch: Partial<Pick<WebhookEndpoint, "name" | "url" | "secret" | "enabled">>
  ) =>
    json<{ endpoint: WebhookEndpoint }>(`/api/webhooks/endpoints/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }),
  deleteWebhookEndpoint: (id: string) =>
    json<void>(`/api/webhooks/endpoints/${encodeURIComponent(id)}`, { method: "DELETE" }),
  listWebhookDeliveries: () =>
    json<{ deliveries: WebhookDeliveryRecord[] }>("/api/webhooks/deliveries"),
  replayWebhookDelivery: (id: string) =>
    json<{ deliveries: WebhookDeliveryRecord[] }>(
      `/api/webhooks/deliveries/${encodeURIComponent(id)}/replay`,
      { method: "POST" }
    ),
  listWebhookSink: () => json<{ entries: WebhookSinkEntry[] }>("/api/webhooks/sink"),
  clearWebhookSink: () => json<void>("/api/webhooks/sink", { method: "DELETE" }),
};

export function qrImageUrl(targetUrl: string): string {
  return `/api/qr?url=${encodeURIComponent(targetUrl)}`;
}
