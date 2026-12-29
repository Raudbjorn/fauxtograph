import express, { Router, type Request, type Response, type NextFunction } from "express";
import type { AppConfig } from "../config.js";
import {
  DocumentConflictError,
  DocumentService,
  DocumentValidationError,
} from "../services/documentService.js";
import { readEditorToken, type EditorSession } from "../services/wopiEditor.js";

type WopiRequest = Request & { editorSession: EditorSession };

/**
 * WOPI host endpoints consumed by Collabora Online:
 * - GET  /api/wopi/files/:docId/:textVersion          (CheckFileInfo)
 * - GET  /api/wopi/files/:docId/:textVersion/contents (GetFile)
 * - POST /api/wopi/files/:docId/:textVersion/contents (PutFile)
 */
export function createWopiRouter(documents: DocumentService, config: AppConfig): Router {
  const router = Router();
  router.use(express.raw({ type: () => true, limit: "25mb" }));

  const verifyToken = (req: Request, res: Response, next: NextFunction) => {
    const token = typeof req.query.access_token === "string" ? req.query.access_token : "";
    const session = readEditorToken(token, config.editorSecret);
    if (!session || session.docId !== req.params.docId) {
      res.status(401).json({ error: "Invalid or expired WOPI access token" });
      return;
    }
    (req as WopiRequest).editorSession = session;
    next();
  };

  router.get("/files/:docId/:textVersion", verifyToken, (req, res) => {
    try {
      const { editorSession } = req as WopiRequest;
      const { doc, fodt } = documents.getForEditing(editorSession.docId);
      res.status(200).json({
        BaseFileName: doc.fileName.replace(/\.pdf$/i, ".fodt"),
        Size: fodt.length,
        Version: doc.generatedAt,
        LastModifiedTime: doc.generatedAt,
        OwnerId: "fauxtograph",
        UserId: editorSession.editorId,
        UserFriendlyName: editorSession.editorName,
        UserCanWrite: true,
        UserCanNotWriteRelative: true,
        PostMessageOrigin: editorSession.origin,
        HideChangeTrackingControls: true,
        HidePrintOption: true,
        HideExportOption: true,
        DisablePrint: true,
        DisableExport: true,
      });
    } catch (error) {
      const status =
        error instanceof DocumentConflictError
          ? 409
          : error instanceof DocumentValidationError
            ? 400
            : (error as { status?: number })?.status ?? 500;
      res.status(status).json({ error: error instanceof Error ? error.message : "Error" });
    }
  });

  router.get("/files/:docId/:textVersion/contents", verifyToken, (req, res) => {
    try {
      const { editorSession } = req as WopiRequest;
      const { fodt } = documents.getForEditing(editorSession.docId);
      res.status(200).type("application/octet-stream").send(fodt);
    } catch (error) {
      const status =
        error instanceof DocumentConflictError
          ? 409
          : (error as { status?: number })?.status ?? 500;
      res.status(status).json({ error: error instanceof Error ? error.message : "Error" });
    }
  });

  router.post("/files/:docId/:textVersion/contents", verifyToken, async (req, res) => {
    try {
      const { editorSession } = req as WopiRequest;
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body ?? "");
      const { generatedAt } = await documents.saveEditedDocument(editorSession.docId, body, {
        openedVersion: req.get("x-cool-wopi-timestamp"),
        isModified: req.get("x-cool-wopi-ismodifiedbyuser") !== "false",
      });
      res.status(200).json({ LastModifiedTime: generatedAt });
    } catch (error) {
      if (error instanceof DocumentConflictError) {
        // Collabora Online's status code for "file changed elsewhere".
        res.status(409).json({ COOLStatusCode: 1010, error: error.message });
        return;
      }
      if (error instanceof DocumentValidationError) {
        res.status(400).json({ error: error.message });
        return;
      }
      res.status(500).json({ error: error instanceof Error ? error.message : "Save failed" });
    }
  });

  return router;
}
