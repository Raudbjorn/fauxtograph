import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import {
  DocumentConflictError,
  DocumentService,
  DocumentValidationError,
} from "../services/documentService.js";
import { SigningService } from "../services/signingService.js";
import { openEditorSession } from "../services/wopiEditor.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 30 * 1024 * 1024 },
});

const createTemplateSchema = z.object({
  templateId: z.string().min(1),
  title: z.string().max(140).optional(),
  senderName: z.string().max(120).optional(),
  blanks: z.record(z.string()).optional(),
});

const updateDocSchema = z.object({
  title: z.string().max(140).optional(),
  senderName: z.string().max(120).optional(),
  blanks: z.record(z.string()).optional(),
});

const sendForSigningSchema = z.object({
  senderName: z.string().max(120).optional(),
  signInOrder: z.boolean().optional(),
  signatureLocation: z.enum(["BottomLastPage", "TopFirstPage"]).optional(),
  includeEvidencePage: z.boolean().optional(),
  applyCryptographicSeal: z.boolean().optional(),
  consentPrompts: z.array(z.string().min(1).max(300)).optional(),
  deliveryChannels: z
    .array(z.enum(["inbox", "direct-link", "webhook", "smtp", "export-dir"]))
    .optional(),
  expireDays: z.number().int().min(1).max(365).optional(),
  signees: z
    .array(
      z.object({
        name: z.string().min(1).max(140),
        email: z.string().email(),
        phoneNumber: z.string().max(40).optional(),
        ssn: z.string().max(40).optional(),
        address: z.string().max(200).optional(),
        reason: z.string().max(140).optional(),
        hidePersonalCode: z.boolean().optional(),
        signingMethod: z.enum(["phone-eid", "draw", "click"]).optional(),
        communicationDeliveryType: z.enum(["Email", "None"]).optional(),
      })
    )
    .min(1),
});

function handleError(res: import("express").Response, error: unknown) {
  if (error instanceof z.ZodError) {
    res.status(400).json({ error: "VALIDATION_ERROR", details: error.flatten() });
    return;
  }
  if (error instanceof DocumentConflictError || error instanceof DocumentValidationError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  const status = (error as { status?: number })?.status ?? 500;
  const message = error instanceof Error ? error.message : "Internal server error";
  res.status(status).json({ error: message });
}

export function createDocumentsRouter(
  documents: DocumentService,
  signing: SigningService,
  config: AppConfig
): Router {
  const router = Router();

  router.get("/templates", (_req, res) => {
    res.json({ templates: documents.listTemplates() });
  });

  router.get("/documents", (_req, res) => {
    const docs = documents.listDocuments();
    const enriched = docs.map((doc) => {
      const proc = doc.signingProcessKey ? signing.getProcess(doc.signingProcessKey) : null;
      return {
        ...doc,
        signingSummary: proc
          ? {
              processKey: proc.key,
              status: proc.status,
              signedCount: proc.signees.filter((s) => s.signed).length,
              totalSignees: proc.signees.length,
            }
          : null,
      };
    });
    res.json({ documents: enriched });
  });

  router.post("/documents/from-template", async (req, res) => {
    try {
      const body = createTemplateSchema.parse(req.body);
      const doc = await documents.createFromTemplate(body);
      res.status(201).json({ document: doc });
    } catch (error) {
      handleError(res, error);
    }
  });

  router.post("/documents/upload", upload.single("file"), async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "No file uploaded (expected form field `file`)" });
        return;
      }
      const doc = await documents.createFromUpload({
        buffer: req.file.buffer,
        originalFileName: req.file.originalname,
        title: typeof req.body?.title === "string" ? req.body.title : undefined,
        senderName: typeof req.body?.senderName === "string" ? req.body.senderName : undefined,
      });
      res.status(201).json({ document: doc });
    } catch (error) {
      handleError(res, error);
    }
  });

  router.get("/documents/:id", (req, res) => {
    const doc = documents.getDocument(req.params.id);
    if (!doc) {
      res.status(404).json({ error: "Document not found" });
      return;
    }
    const proc = doc.signingProcessKey ? signing.getProcess(doc.signingProcessKey) : null;
    const seal = proc && proc.status === "Completed" ? signing.verifySeal(proc.key) : null;
    res.json({
      document: doc,
      signingProcess: proc ? signing.toWorkbenchView(proc) : null,
      seal,
    });
  });

  router.patch("/documents/:id", async (req, res) => {
    try {
      const body = updateDocSchema.parse(req.body);
      const doc = await documents.updateDocument(req.params.id, body);
      res.json({ document: doc });
    } catch (error) {
      handleError(res, error);
    }
  });

  router.delete("/documents/:id", (req, res) => {
    const deleted = documents.deleteDocument(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: "Document not found" });
      return;
    }
    res.status(204).end();
  });

  router.get("/documents/:id/pdf", (req, res) => {
    const result = documents.getPdf(req.params.id);
    if (!result) {
      res.status(404).json({ error: "PDF not found" });
      return;
    }
    res
      .status(200)
      .set({
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(result.fileName)}`,
        "Cache-Control": "no-store",
      })
      .send(result.buffer);
  });

  router.get("/documents/:id/fodt", (req, res) => {
    try {
      const { doc, fodt } = documents.getForEditing(req.params.id);
      res
        .status(200)
        .set({
          "Content-Type": "application/vnd.oasis.opendocument.text-flat-xml",
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(doc.fileName.replace(/\.pdf$/i, ".fodt"))}`,
          "Cache-Control": "no-store",
        })
        .send(fodt);
    } catch (error) {
      handleError(res, error);
    }
  });

  router.post("/documents/:id/restore", async (req, res) => {
    try {
      const doc = await documents.restoreOriginalText(req.params.id);
      res.json({ document: doc });
    } catch (error) {
      handleError(res, error);
    }
  });

  router.post("/documents/:id/editor", async (req, res) => {
    try {
      const { doc } = documents.getForEditing(req.params.id);
      const origin =
        req.get("origin") ||
        `${req.protocol}://${req.get("host") ?? new URL(config.publicUrl).host}`;
      const session = await openEditorSession({
        officeUrl: config.officeUrl,
        wopiFilesBaseUrl: config.wopiFilesBaseUrl,
        secret: config.editorSecret,
        docId: doc.id,
        textVersion: doc.textVersion,
        editorId: "workbench-user",
        editorName:
          typeof req.body?.editorName === "string" && req.body.editorName.trim()
            ? req.body.editorName.trim()
            : "Fauxtograph User",
        origin,
      });
      res.json(session);
    } catch (error) {
      handleError(res, error);
    }
  });

  router.post("/documents/:id/send", async (req, res) => {
    try {
      const doc = documents.getDocument(req.params.id);
      if (!doc) {
        res.status(404).json({ error: "Document not found" });
        return;
      }
      if (doc.status !== "DRAFT") {
        res.status(409).json({ error: "Document has already been sent for signing" });
        return;
      }
      const body = sendForSigningSchema.parse(req.body);
      const pdfInfo = documents.getPdf(doc.id);
      if (!pdfInfo) {
        res.status(400).json({ error: "Document PDF is missing" });
        return;
      }

      const expireDays = body.expireDays ?? 30;
      const proc = await signing.createProcess({
        pdf: pdfInfo.buffer,
        pdfFileName: doc.fileName,
        documentId: doc.id,
        senderName: body.senderName || doc.senderName,
        signees: body.signees,
        signInOrder: body.signInOrder,
        signatureLocation: body.signatureLocation,
        includeEvidencePage: body.includeEvidencePage,
        applyCryptographicSeal: body.applyCryptographicSeal,
        consentPrompts: body.consentPrompts,
        deliveryChannels: body.deliveryChannels,
        expireDate: new Date(Date.now() + expireDays * 864e5).toISOString(),
        meta: { documentId: doc.id, title: doc.title },
      });

      const updatedDoc = documents.getDocument(doc.id);
      res.status(201).json({
        document: updatedDoc,
        signingProcess: signing.toWorkbenchView(proc),
      });
    } catch (error) {
      handleError(res, error);
    }
  });

  return router;
}
