import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  DocumentRecord,
  InboxMessage,
  SigningProcess,
  WebhookDeliveryRecord,
  WebhookEndpoint,
  WebhookSinkEntry,
} from "./types.js";

const SAFE_ID = /^[a-zA-Z0-9_-]{4,80}$/;

function assertSafeId(id: string, label: string): string {
  if (!SAFE_ID.test(id)) {
    throw new Error(`Invalid ${label}: ${id}`);
  }
  return id;
}

function readJson<T>(filePath: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, filePath);
}

/**
 * Local file-backed persistence store for Fauxtograph.
 * Zero external database dependencies: every document, signing process,
 * inbox email, webhook log, export, and local cert lives cleanly under `dataDir`.
 */
export class DataStore {
  readonly dataDir: string;
  readonly docsDir: string;
  readonly signingDir: string;
  readonly inboxDir: string;
  readonly webhooksDir: string;
  readonly certsDir: string;
  readonly exportsDir: string;

  constructor(dataDir: string, exportsDir?: string) {
    this.dataDir = path.resolve(dataDir);
    this.docsDir = path.join(this.dataDir, "documents");
    this.signingDir = path.join(this.dataDir, "signing");
    this.inboxDir = path.join(this.dataDir, "inbox");
    this.webhooksDir = path.join(this.dataDir, "webhooks");
    this.certsDir = path.join(this.dataDir, "certs");
    this.exportsDir = path.resolve(exportsDir ?? path.join(this.dataDir, "exports"));

    for (const dir of [
      this.dataDir,
      this.docsDir,
      this.signingDir,
      this.inboxDir,
      this.webhooksDir,
      this.certsDir,
      this.exportsDir,
    ]) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
  }

  // ── Documents ──────────────────────────────────────────────────────────────

  docPath(docId: string, file = ""): string {
    return path.join(this.docsDir, assertSafeId(docId, "document id"), file);
  }

  saveDocument(doc: DocumentRecord): void {
    writeJsonAtomic(this.docPath(doc.id, "meta.json"), doc);
  }

  getDocument(docId: string): DocumentRecord | null {
    if (!SAFE_ID.test(docId)) return null;
    return readJson<DocumentRecord | null>(this.docPath(docId, "meta.json"), null);
  }

  listDocuments(): DocumentRecord[] {
    if (!fs.existsSync(this.docsDir)) return [];
    const results: DocumentRecord[] = [];
    for (const entry of fs.readdirSync(this.docsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const doc = this.getDocument(entry.name);
      if (doc) results.push(doc);
    }
    return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  deleteDocument(docId: string): boolean {
    if (!SAFE_ID.test(docId)) return false;
    const dir = this.docPath(docId);
    if (!fs.existsSync(dir)) return false;
    fs.rmSync(dir, { recursive: true, force: true });
    return true;
  }

  writeDocFile(docId: string, fileName: string, content: Buffer | string): void {
    const target = this.docPath(docId, fileName);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }

  readDocFile(docId: string, fileName: string): Buffer | null {
    const target = this.docPath(docId, fileName);
    if (!fs.existsSync(target)) return null;
    return fs.readFileSync(target);
  }

  // ── Signing processes ──────────────────────────────────────────────────────

  processPath(processKey: string, file = ""): string {
    return path.join(this.signingDir, assertSafeId(processKey, "process key"), file);
  }

  saveProcess(proc: SigningProcess): void {
    writeJsonAtomic(this.processPath(proc.key, "process.json"), proc);
  }

  getProcess(processKey: string): SigningProcess | null {
    if (!SAFE_ID.test(processKey)) return null;
    return readJson<SigningProcess | null>(this.processPath(processKey, "process.json"), null);
  }

  listProcesses(): SigningProcess[] {
    if (!fs.existsSync(this.signingDir)) return [];
    const results: SigningProcess[] = [];
    for (const entry of fs.readdirSync(this.signingDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const proc = this.getProcess(entry.name);
      if (proc) results.push(proc);
    }
    return results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  findSignee(processKey: string, signeeKey: string) {
    const proc = this.getProcess(processKey);
    const signee = proc?.signees.find((s) => s.key === signeeKey);
    return proc && signee ? { proc, signee } : null;
  }

  findByDownloadToken(token: string): { proc: SigningProcess; signeeKey: string } | null {
    if (!token || token.length < 12) return null;
    for (const proc of this.listProcesses()) {
      const signee = proc.signees.find((s) => s.downloadToken === token);
      if (signee) return { proc, signeeKey: signee.key };
    }
    return null;
  }

  writeProcessFile(processKey: string, fileName: string, content: Buffer | string): void {
    const target = this.processPath(processKey, fileName);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }

  readProcessFile(processKey: string, fileName: string): Buffer | null {
    const target = this.processPath(processKey, fileName);
    if (!fs.existsSync(target)) return null;
    return fs.readFileSync(target);
  }

  // ── Mock Inbox ─────────────────────────────────────────────────────────────

  saveInboxMessage(msg: InboxMessage): void {
    writeJsonAtomic(path.join(this.inboxDir, `${assertSafeId(msg.id, "mail id")}.json`), msg);
  }

  listInboxMessages(): InboxMessage[] {
    if (!fs.existsSync(this.inboxDir)) return [];
    const msgs: InboxMessage[] = [];
    for (const file of fs.readdirSync(this.inboxDir)) {
      if (!file.endsWith(".json")) continue;
      const parsed = readJson<InboxMessage | null>(path.join(this.inboxDir, file), null);
      if (parsed) msgs.push(parsed);
    }
    return msgs.sort((a, b) => b.datetime.localeCompare(a.datetime));
  }

  getInboxMessage(id: string): InboxMessage | null {
    if (!SAFE_ID.test(id)) return null;
    return readJson<InboxMessage | null>(path.join(this.inboxDir, `${id}.json`), null);
  }

  clearInbox(): void {
    if (!fs.existsSync(this.inboxDir)) return;
    for (const file of fs.readdirSync(this.inboxDir)) {
      if (file.endsWith(".json")) fs.unlinkSync(path.join(this.inboxDir, file));
    }
  }

  // ── Webhooks ───────────────────────────────────────────────────────────────

  listWebhookEndpoints(): WebhookEndpoint[] {
    return readJson<WebhookEndpoint[]>(path.join(this.webhooksDir, "endpoints.json"), []);
  }

  saveWebhookEndpoints(endpoints: WebhookEndpoint[]): void {
    writeJsonAtomic(path.join(this.webhooksDir, "endpoints.json"), endpoints);
  }

  listWebhookDeliveries(): WebhookDeliveryRecord[] {
    return readJson<WebhookDeliveryRecord[]>(path.join(this.webhooksDir, "deliveries.json"), []);
  }

  appendWebhookDelivery(record: WebhookDeliveryRecord): void {
    const all = this.listWebhookDeliveries();
    all.unshift(record);
    writeJsonAtomic(path.join(this.webhooksDir, "deliveries.json"), all.slice(0, 200));
  }

  listWebhookSinkEntries(): WebhookSinkEntry[] {
    return readJson<WebhookSinkEntry[]>(path.join(this.webhooksDir, "sink.json"), []);
  }

  appendWebhookSinkEntry(entry: WebhookSinkEntry): void {
    const all = this.listWebhookSinkEntries();
    all.unshift(entry);
    writeJsonAtomic(path.join(this.webhooksDir, "sink.json"), all.slice(0, 100));
  }

  clearWebhookSink(): void {
    writeJsonAtomic(path.join(this.webhooksDir, "sink.json"), []);
  }
}
