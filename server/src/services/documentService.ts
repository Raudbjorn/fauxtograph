import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import type { AppConfig } from "../config.js";
import type { DataStore } from "../store.js";
import type { DocumentRecord, TemplateDefinition, TemplateField } from "../types.js";
import {
  extractPlaceholders,
  fillTemplate,
  findLostBlanks,
  humanizeKey,
  isFodtDocument,
  readBlanks,
  updateBlanks,
  withSignatureRoom,
  withTitle,
} from "./documentXml.js";
import { convertUploadToFodt, renderFodtToPdf } from "./officeConverter.js";

const newDocId = () => `doc_${crypto.randomBytes(8).toString("hex")}`;

function isoDateOffset(days = 0): string {
  const d = new Date(Date.now() + days * 864e5);
  return d.toISOString().slice(0, 10);
}

function resolveDefault(value?: string): string {
  if (!value) return "";
  if (value === "{{TODAY}}") return isoDateOffset(0);
  if (value === "{{PLUS_90_DAYS}}") return isoDateOffset(90);
  return value;
}

function sanitizeFileName(title: string): string {
  const clean = title.replace(/[\\/:*?"<>|]/g, "").trim() || "document";
  return clean.toLowerCase().endsWith(".pdf") ? clean : `${clean}.pdf`;
}

async function countPdfPages(pdf: Buffer): Promise<number> {
  try {
    const doc = await PDFDocument.load(pdf);
    return doc.getPageCount();
  } catch {
    return 1;
  }
}

export class DocumentConflictError extends Error {
  readonly status = 409;
  constructor(message: string) {
    super(message);
  }
}

export class DocumentValidationError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
  }
}

export class DocumentService {
  constructor(
    private readonly store: DataStore,
    private readonly config: AppConfig
  ) {}

  listTemplates(): TemplateDefinition[] {
    const catalogPath = path.join(this.config.templatesDir, "index.json");
    const raw = JSON.parse(fs.readFileSync(catalogPath, "utf8")) as TemplateDefinition[];
    return raw.map((t) => ({
      ...t,
      fields: t.fields.map((f) => ({
        ...f,
        defaultValue: resolveDefault(f.defaultValue),
      })),
    }));
  }

  getTemplate(templateId: string): { definition: TemplateDefinition; fodt: string } | null {
    const def = this.listTemplates().find((t) => t.id === templateId);
    if (!def) return null;
    const fodtPath = path.join(this.config.templatesDir, def.file);
    if (!fs.existsSync(fodtPath)) return null;
    return { definition: def, fodt: fs.readFileSync(fodtPath, "utf8") };
  }

  listDocuments(): DocumentRecord[] {
    return this.store.listDocuments();
  }

  getDocument(docId: string): DocumentRecord | null {
    return this.store.getDocument(docId);
  }

  deleteDocument(docId: string): boolean {
    return this.store.deleteDocument(docId);
  }

  private requireDraftEditable(doc: DocumentRecord): void {
    if (doc.status !== "DRAFT") {
      throw new DocumentConflictError("Document has already been sent for signing");
    }
    if (!doc.editable) {
      throw new DocumentValidationError("PDF-only uploaded documents cannot be edited in the word processor");
    }
  }

  /** Creates a new editable document from a built-in OpenDocument template. */
  async createFromTemplate(input: {
    templateId: string;
    title?: string;
    senderName?: string;
    blanks?: Record<string, string>;
  }): Promise<DocumentRecord> {
    const tpl = this.getTemplate(input.templateId);
    if (!tpl) {
      throw new DocumentValidationError(`Unknown template: ${input.templateId}`);
    }

    const title = (input.title?.trim() || tpl.definition.defaultTitle).slice(0, 140);
    const senderName = (input.senderName?.trim() || "Fauxtograph").slice(0, 120);
    const blanks: Record<string, string> = {};
    for (const field of tpl.definition.fields) {
      blanks[field.key] = input.blanks?.[field.key] ?? field.defaultValue ?? "";
    }

    const filled = withTitle(fillTemplate(tpl.fodt, blanks), title);
    const pdf = await renderFodtToPdf(withSignatureRoom(filled), this.config.officeUrl);
    const pageCount = await countPdfPages(pdf);
    const now = new Date().toISOString();
    const id = newDocId();

    this.store.writeDocFile(id, "original.fodt", tpl.fodt);
    this.store.writeDocFile(id, "draft.fodt", filled);
    this.store.writeDocFile(id, "draft.pdf", pdf);

    const record: DocumentRecord = {
      id,
      title,
      fileName: sanitizeFileName(title),
      source: "template",
      editable: true,
      templateId: tpl.definition.id,
      status: "DRAFT",
      fields: tpl.definition.fields,
      blanks,
      lostBlanks: [],
      createdAt: now,
      updatedAt: now,
      generatedAt: now,
      textVersion: String(Date.parse(now)),
      editedAt: null,
      signingProcessKey: null,
      senderName,
      pageCount,
    };
    this.store.saveDocument(record);
    return record;
  }

  /**
   * Creates a document from a user-supplied file:
   * - `.pdf`: stored directly for preview and signing (non-editable).
   * - `.fodt`, `.docx`, `.odt`, `.rtf`, `.txt`, `.html`: converted to `.fodt` so it
   *   can be edited in Collabora Online AND any `{{PLACEHOLDER}}` tags become live form fields!
   */
  async createFromUpload(input: {
    buffer: Buffer;
    originalFileName: string;
    title?: string;
    senderName?: string;
  }): Promise<DocumentRecord> {
    const ext = path.extname(input.originalFileName).toLowerCase();
    const stem = path.basename(input.originalFileName, ext) || "Uploaded Document";
    const title = (input.title?.trim() || stem).slice(0, 140);
    const senderName = (input.senderName?.trim() || "Fauxtograph").slice(0, 120);
    const now = new Date().toISOString();
    const id = newDocId();

    // Direct PDF upload
    if (ext === ".pdf" || input.buffer.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
      if (!input.buffer.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
        throw new DocumentValidationError("Uploaded .pdf file does not begin with a valid %PDF header");
      }
      const pageCount = await countPdfPages(input.buffer);
      this.store.writeDocFile(id, "draft.pdf", input.buffer);
      const record: DocumentRecord = {
        id,
        title,
        fileName: sanitizeFileName(title),
        source: "upload-pdf",
        editable: false,
        templateId: null,
        status: "DRAFT",
        fields: [],
        blanks: {},
        lostBlanks: [],
        createdAt: now,
        updatedAt: now,
        generatedAt: now,
        textVersion: String(Date.parse(now)),
        editedAt: null,
        signingProcessKey: null,
        senderName,
        pageCount,
      };
      this.store.saveDocument(record);
      return record;
    }

    const editableExts = new Set([".fodt", ".docx", ".odt", ".rtf", ".txt", ".html", ".htm"]);
    if (!editableExts.has(ext)) {
      throw new DocumentValidationError(
        `Unsupported file type "${ext}". Supported: .pdf, .docx, .odt, .fodt, .rtf, .txt, .html`
      );
    }

    const rawFodt =
      ext === ".fodt"
        ? input.buffer.toString("utf8")
        : await convertUploadToFodt(input.buffer, input.originalFileName, this.config.officeUrl);

    if (!isFodtDocument(Buffer.from(rawFodt, "utf8"))) {
      throw new DocumentValidationError("Could not parse uploaded file as an OpenDocument text file");
    }

    // Automatically discover any {{PLACEHOLDER}} tags inside an uploaded template!
    const placeholders = extractPlaceholders(rawFodt);
    const fields: TemplateField[] = placeholders.map((key) => ({
      key,
      label: humanizeKey(key),
      type: key.includes("DATE") ? "date" : "text",
      defaultValue: "",
    }));
    const blanks: Record<string, string> = {};
    for (const key of placeholders) blanks[key] = "";

    const draftFodt = withTitle(
      placeholders.length > 0 ? fillTemplate(rawFodt, blanks) : rawFodt,
      title
    );
    const pdf = await renderFodtToPdf(withSignatureRoom(draftFodt), this.config.officeUrl);
    const pageCount = await countPdfPages(pdf);

    this.store.writeDocFile(id, "original.fodt", rawFodt);
    this.store.writeDocFile(id, "draft.fodt", draftFodt);
    this.store.writeDocFile(id, "draft.pdf", pdf);

    const record: DocumentRecord = {
      id,
      title,
      fileName: sanitizeFileName(title),
      source: "upload-editable",
      editable: true,
      templateId: null,
      status: "DRAFT",
      fields,
      blanks,
      lostBlanks: [],
      createdAt: now,
      updatedAt: now,
      generatedAt: now,
      textVersion: String(Date.parse(now)),
      editedAt: null,
      signingProcessKey: null,
      senderName,
      pageCount,
    };
    this.store.saveDocument(record);
    return record;
  }

  /**
   * Updates template form blanks (and optional title/senderName), rewriting ONLY changed
   * bookmarks so any manual Collabora Online edits stay completely untouched!
   */
  async updateDocument(
    docId: string,
    patch: { title?: string; senderName?: string; blanks?: Record<string, string> }
  ): Promise<DocumentRecord> {
    const doc = this.store.getDocument(docId);
    if (!doc) throw Object.assign(new Error("Document not found"), { status: 404 });
    if (doc.status !== "DRAFT") {
      throw new DocumentConflictError("Document has already been sent for signing");
    }

    const nextTitle = patch.title?.trim() ? patch.title.trim().slice(0, 140) : doc.title;
    const nextSender = patch.senderName?.trim()
      ? patch.senderName.trim().slice(0, 120)
      : doc.senderName;
    const nextBlanks = patch.blanks ? { ...doc.blanks, ...patch.blanks } : doc.blanks;

    const changedBlanks: Record<string, string> = {};
    for (const key of Object.keys(nextBlanks)) {
      if (nextBlanks[key] !== doc.blanks[key]) {
        changedBlanks[key] = nextBlanks[key];
      }
    }

    const titleChanged = nextTitle !== doc.title;
    const hasChanges = Object.keys(changedBlanks).length > 0 || titleChanged;

    if (!hasChanges && nextSender === doc.senderName) {
      return doc;
    }

    const now = new Date().toISOString();
    doc.title = nextTitle;
    doc.fileName = sanitizeFileName(nextTitle);
    doc.senderName = nextSender;
    doc.blanks = nextBlanks;
    doc.updatedAt = now;

    if (doc.editable && hasChanges) {
      const currentBuf = this.store.readDocFile(doc.id, "draft.fodt");
      if (!currentBuf) throw new Error("Missing draft.fodt");
      let xml = currentBuf.toString("utf8");
      if (Object.keys(changedBlanks).length > 0) {
        xml = updateBlanks(xml, changedBlanks);
      }
      xml = withTitle(xml, nextTitle);

      const pdf = await renderFodtToPdf(withSignatureRoom(xml), this.config.officeUrl);
      this.store.writeDocFile(doc.id, "draft.fodt", xml);
      this.store.writeDocFile(doc.id, "draft.pdf", pdf);
      doc.pageCount = await countPdfPages(pdf);
      doc.lostBlanks = findLostBlanks(
        xml,
        doc.fields.map((f) => f.key)
      );
      doc.generatedAt = now;
      doc.textVersion = String(Date.parse(now));
    }

    this.store.saveDocument(doc);
    return doc;
  }

  /** Drops free-form word-processor edits and regenerates from original.fodt keeping current blanks. */
  async restoreOriginalText(docId: string): Promise<DocumentRecord> {
    const doc = this.store.getDocument(docId);
    if (!doc) throw Object.assign(new Error("Document not found"), { status: 404 });
    this.requireDraftEditable(doc);

    const originalBuf = this.store.readDocFile(doc.id, "original.fodt");
    if (!originalBuf) throw new DocumentValidationError("No original template stored for this document");

    const originalXml = originalBuf.toString("utf8");
    const restored = withTitle(
      doc.fields.length > 0 ? fillTemplate(originalXml, doc.blanks) : originalXml,
      doc.title
    );
    const pdf = await renderFodtToPdf(withSignatureRoom(restored), this.config.officeUrl);
    const now = new Date().toISOString();

    this.store.writeDocFile(doc.id, "draft.fodt", restored);
    this.store.writeDocFile(doc.id, "draft.pdf", pdf);

    doc.pageCount = await countPdfPages(pdf);
    doc.lostBlanks = [];
    doc.editedAt = null;
    doc.generatedAt = now;
    doc.updatedAt = now;
    doc.textVersion = String(Date.parse(now));
    this.store.saveDocument(doc);
    return doc;
  }

  /** Reads the editable FODT buffer for WOPI CheckFileInfo / GetFile. */
  getForEditing(docId: string): { doc: DocumentRecord; fodt: Buffer } {
    const doc = this.store.getDocument(docId);
    if (!doc) throw Object.assign(new Error("Document not found"), { status: 404 });
    this.requireDraftEditable(doc);
    const fodt = this.store.readDocFile(doc.id, "draft.fodt");
    if (!fodt) throw new Error("Editable draft file not found");
    return { doc, fodt };
  }

  /**
   * WOPI PutFile handler: saves edits from Collabora Online, reads back modified bookmark
   * blanks so the sidebar form stays synchronized, and re-renders the PDF preview.
   */
  async saveEditedDocument(
    docId: string,
    contents: Buffer,
    options: { openedVersion?: string; isModified: boolean }
  ): Promise<{ generatedAt: string; doc: DocumentRecord }> {
    const doc = this.store.getDocument(docId);
    if (!doc) throw Object.assign(new Error("Document not found"), { status: 404 });
    this.requireDraftEditable(doc);

    if (options.openedVersion && options.openedVersion !== doc.generatedAt) {
      throw new DocumentConflictError("The document was modified elsewhere");
    }
    if (!options.isModified) {
      return { generatedAt: doc.generatedAt, doc };
    }
    if (!isFodtDocument(contents)) {
      throw new DocumentValidationError("Uploaded editor content is not a valid Flat OpenDocument (.fodt)");
    }

    const xml = contents.toString("utf8");
    const fieldKeys = doc.fields.map((f) => f.key);
    const liveBlanks = readBlanks(xml, fieldKeys);
    const nextBlanks = { ...doc.blanks };
    for (const key of fieldKeys) {
      if (liveBlanks[key] !== undefined && liveBlanks[key] !== (doc.blanks[key] ?? "").trim()) {
        nextBlanks[key] = liveBlanks[key].slice(0, 500);
      }
    }

    const pdf = await renderFodtToPdf(withSignatureRoom(xml), this.config.officeUrl);
    const now = new Date().toISOString();

    this.store.writeDocFile(doc.id, "draft.fodt", xml);
    this.store.writeDocFile(doc.id, "draft.pdf", pdf);

    doc.blanks = nextBlanks;
    doc.lostBlanks = findLostBlanks(xml, fieldKeys);
    doc.pageCount = await countPdfPages(pdf);
    doc.generatedAt = now;
    doc.editedAt = now;
    doc.updatedAt = now;
    this.store.saveDocument(doc);

    return { generatedAt: now, doc };
  }

  /** Returns the signed PDF when completed, otherwise the latest draft PDF. */
  getPdf(docId: string): { buffer: Buffer; fileName: string; isSigned: boolean } | null {
    const doc = this.store.getDocument(docId);
    if (!doc) return null;
    if (doc.status === "SIGNED") {
      const signed = this.store.readDocFile(doc.id, "signed.pdf");
      if (signed) return { buffer: signed, fileName: doc.fileName, isSigned: true };
    }
    const draft = this.store.readDocFile(doc.id, "draft.pdf");
    if (!draft) return null;
    return { buffer: draft, fileName: doc.fileName, isSigned: false };
  }
}
