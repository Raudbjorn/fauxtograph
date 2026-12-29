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
}

export type SigningMethod = "phone-eid" | "draw" | "click";
export type SignatureLocation = "BottomLastPage" | "TopFirstPage";
export type DeliveryChannel = "inbox" | "direct-link" | "webhook" | "smtp" | "export-dir";
export type CommunicationDeliveryType = "Email" | "None";

export interface SigneeInput {
  name: string;
  email: string;
  phoneNumber?: string;
  ssn?: string;
  address?: string;
  postalCode?: string;
  city?: string;
  reason?: string;
  signatureType?: string;
  hidePersonalCode?: boolean;
  language?: string;
  signingMethod?: SigningMethod;
  communicationDeliveryType?: CommunicationDeliveryType;
}

export interface SigneeRecord {
  key: string;
  name: string;
  email: string;
  phoneNumber: string;
  ssn: string;
  address: string;
  postalCode: string;
  city: string;
  reason: string;
  signatureType: string;
  hidePersonalCode: boolean;
  language: string;
  signingMethod: SigningMethod;
  communicationDeliveryType: CommunicationDeliveryType;
  signed: boolean;
  viewedAt: string | null;
  requestedAt: string | null;
  signedAt: string | null;
  signatureImageDataUrl?: string | null;
  typedSignature?: string | null;
  downloadToken: string;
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

export type SigningProcessStatus = "Created" | "PartiallySigned" | "Completed" | "Canceled" | "Expired";

export interface SigningProcess {
  key: string;
  documentId: string | null;
  status: SigningProcessStatus;
  createdAt: string;
  completedAt: string | null;
  expireDate: string;
  flowKey: string;
  user: string;
  senderName: string;
  meta: Record<string, string>;
  pdfFileName: string;
  requiresAuth: boolean;
  signInOrder: boolean;
  signatureLocation: SignatureLocation;
  flattenDocument: boolean;
  includeEvidencePage: boolean;
  applyCryptographicSeal: boolean;
  consentPrompts: string[];
  deliveryChannels: DeliveryChannel[];
  pageCount: number;
  originalSha256: string;
  signedSha256: string | null;
  exportPath: string | null;
  signees: SigneeRecord[];
  deliveries: DeliveryAttempt[];
}

export interface InboxAttachment {
  filename: string;
  type: string;
  content: string; // base64
}

export interface InboxMessage {
  id: string;
  datetime: string;
  from: { email: string; name?: string };
  to: { email: string; name?: string }[];
  subject: string;
  html?: string;
  text?: string;
  attachments: InboxAttachment[];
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

export interface OfficeStatus {
  collaboraAvailable: boolean;
  collaboraUrl: string;
  localSofficeAvailable: boolean;
  conversionMode: "collabora" | "soffice" | "unavailable";
  smtpConfigured: boolean;
  exportEnabled: boolean;
  exportDir: string;
}
