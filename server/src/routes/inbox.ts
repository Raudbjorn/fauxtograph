import { Router } from "express";
import { InboxService } from "../services/inboxService.js";

export function createInboxRouters(inbox: InboxService) {
  const apiRouter = Router();

  apiRouter.get("/inbox", (_req, res) => {
    res.json({ messages: inbox.listMessages() });
  });

  apiRouter.get("/inbox/:id", (req, res) => {
    const message = inbox.getMessage(req.params.id);
    if (!message) {
      res.status(404).json({ error: "Message not found" });
      return;
    }
    res.json({ message });
  });

  apiRouter.delete("/inbox", (_req, res) => {
    inbox.clear();
    res.status(204).end();
  });

  // Drop-in SendGrid v3 mock receiver (`/v3/mail/send`)
  const sendgridRouter = Router();
  sendgridRouter.post("/mail/send", (req, res) => {
    const created = inbox.recordSendGridPayload((req.body ?? {}) as Record<string, unknown>);
    res.status(202).json({ accepted: created.length, ids: created.map((m) => m.id) });
  });

  return { apiRouter, sendgridRouter };
}
