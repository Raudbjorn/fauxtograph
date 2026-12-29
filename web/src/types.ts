export interface TemplateField {
  key: string;
  label: string;
  type: "text" | "date";
  defaultValue?: string;
  wide?: boolean;
}

export interface TemplateDefinition {
  id: string;
  name: string;
  description: string;
  file: string;
  defaultTitle: string;
  fields: TemplateField[];
}

export type DocumentSource = "template" | "upload-editable" | "upload-pdf" | "external-signing";
export type DocumentStatus =
  | "DRAFT"
  | "SENT"
  | "PARTIALLY_SIGNED"
  | "SIGNED"
  | "CANCELED"
  | "EXPIRED";

export interface DocumentRecord {
  id: string;
  title: string;
  fileName: string;
  source: DocumentSource;
  editable: boolean;
  templateId: string | null;
  status: DocumentStatus;
  fields: TemplateField[];
  blanks: Record<string, string>;
  lostBlanks: string[];
  createdAt: string;
  updatedAt: string;
  generatedAt: string;
  textVersion: string;
  editedAt: string | null;
  signingProcessKey: string | null;
  senderName: string;
  pageCount: number;
  signingSummary?: {
    processKey: string;
    status: string;
    signedCount: number;
    totalSignees: number;
  } | null;
}

export type SigningMethod = "phone-eid" | "draw" | "click";
export type SignatureLocation = "BottomLastPage" | "TopFirstPage";
export type DeliveryChannel = "inbox" | "direct-link" | "webhook" | "smtp" | "export-dir";

export interface SigneeView {
  key: string;
  name: string;
  email: string;
  phoneNumber: string;
  ssn: string;
  reason: string;
  hidePersonalCode: boolean;
  signingMethod: SigningMethod;
  communicationDeliveryType: "Email" | "None";
  signed: boolean;
  viewedAt: string | null;
  requestedAt: string | null;
  signedAt: string | null;
  downloadToken: string;
  signingUrl: string;
  downloadUrl: string;
  taktikalDownloadUrl: string;
  waitingForTurn: boolean;
}

export interface DeliveryAttempt {
  id: string;
  timestamp: string;
  phase: "invite" | "completed" | "manual-resend";
  channel: DeliveryChannel;
  recipient: string;
  status: "sent" | "failed" | "skipped";
  detail: string;
}

export interface SigningProcessView {
  key: string;
  documentId: string | null;
  status: "Created" | "PartiallySigned" | "Completed" | "Canceled" | "Expired";
  createdAt: string;
  completedAt: string | null;
  expireDate: string;
  senderName: string;
  pdfFileName: string;
  signInOrder: boolean;
  signatureLocation: SignatureLocation;
  includeEvidencePage: boolean;
  applyCryptographicSeal: boolean;
  consentPrompts: string[];
  deliveryChannels: DeliveryChannel[];
  pageCount: number;
  originalSha256: string;
  signedSha256: string | null;
  exportPath: string | null;
  signees: SigneeView[];
  deliveries: DeliveryAttempt[];
}

export interface SealVerificationResult {
  sealed: boolean;
  valid: boolean;
  tampered: boolean;
  signer: string | null;
  issuer: string | null;
  signingTime: string | null;
  byteRange: number[] | null;
  pdfSha256: string;
  detail: string;
}

export interface HealthResponse {
  ok: boolean;
  publicUrl: string;
  office: {
    collaboraAvailable: boolean;
    collaboraUrl: string;
    localSofficeAvailable: boolean;
    conversionMode: "collabora" | "soffice" | "unavailable";
    smtpConfigured: boolean;
    exportEnabled: boolean;
    exportDir: string;
  };
  taktikal: {
    endpoint: string;
    companyKey: string;
    flowKey: string;
  };
  stats: {
    documents: number;
    processes: number;
    inboxCount: number;
    webhookEndpoints: number;
  };
}

export interface InboxMessage {
  id: string;
  datetime: string;
  from: { email: string; name?: string };
  to: { email: string; name?: string }[];
  subject: string;
  html?: string;
  text?: string;
  attachments: { filename: string; type: string; content: string }[];
  meta?: Record<string, string>;
}

export interface WebhookEndpoint {
  id: string;
  name: string;
  url: string;
  secret: string;
  enabled: boolean;
  createdAt: string;
  builtin?: boolean;
}

export interface WebhookDeliveryRecord {
  id: string;
  endpointId: string;
  endpointName: string;
  url: string;
  processKey: string;
  eventType: number;
  eventName: string;
  timestamp: string;
  webhookId: string;
  webhookTimestamp: string;
  webhookSignature: string;
  attempts: number;
  statusCode: number | null;
  success: boolean;
  responsePreview: string;
  payloadSummary: {
    processKey: string;
    eventType: number;
    signeesCount: number;
    hasSignedDocument: boolean;
    downloadUrl: string | null;
  };
}

export interface WebhookSinkEntry {
  id: string;
  receivedAt: string;
  webhookId: string;
  webhookTimestamp: string;
  webhookSignature: string;
  signatureValid: boolean;
  eventType: number | null;
  processKey: string | null;
  bodyPreview: string;
  hasSignedDocument: boolean;
}

export interface SigneePortalData {
  processKey: string;
  signeeKey: string;
  name: string;
  email: string;
  phoneNumber: string;
  reason: string;
  signingMethod: SigningMethod;
  signed: boolean;
  signedAt: string | null;
  completed: boolean;
  waitingForTurn: boolean;
  signInOrder: boolean;
  senderName: string;
  fileName: string;
  pageCount: number;
  consentPrompts: string[];
  deliveryChannels: DeliveryChannel[];
  downloadUrl: string;
  taktikalDownloadUrl: string;
  signeesProgress: {
    name: string;
    signed: boolean;
    signedAt: string | null;
    isCurrent: boolean;
  }[];
}
