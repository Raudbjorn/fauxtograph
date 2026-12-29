import express, { Router } from "express";
import { z } from "zod";
import { SigningService } from "../services/signingService.js";
import { WebhookService } from "../services/webhookService.js";

const addEndpointSchema = z.object({
  name: z.string().min(1).max(100),
  url: z.string().url(),
  secret: z.string().max(200).optional(),
  enabled: z.boolean().optional(),
});

const patchEndpointSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  url: z.string().url().optional(),
  secret: z.string().max(200).optional(),
  enabled: z.boolean().optional(),
});

export function createWebhooksRouter(webhooks: WebhookService, signing: SigningService): Router {
  const router = Router();

  router.get("/webhooks/endpoints", (_req, res) => {
    res.json({ endpoints: webhooks.listEndpoints() });
  });

  router.post("/webhooks/endpoints", (req, res) => {
    try {
      const body = addEndpointSchema.parse(req.body);
      const endpoint = webhooks.addEndpoint(body);
      res.status(201).json({ endpoint });
    } catch (error) {
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: "VALIDATION_ERROR", details: error.flatten() });
        return;
      }
      res.status(500).json({ error: error instanceof Error ? error.message : "Error" });
    }
  });

  router.patch("/webhooks/endpoints/:id", (req, res) => {
    try {
      const body = patchEndpointSchema.parse(req.body);
      const endpoint = webhooks.updateEndpoint(req.params.id, body);
      if (!endpoint) {
        res.status(404).json({ error: "Webhook endpoint not found" });
        return;
      }
      res.json({ endpoint });
    } catch (error) {
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: "VALIDATION_ERROR", details: error.flatten() });
        return;
      }
      res.status(500).json({ error: error instanceof Error ? error.message : "Error" });
    }
  });

  router.delete("/webhooks/endpoints/:id", (req, res) => {
    const ok = webhooks.deleteEndpoint(req.params.id);
    if (!ok) {
      res.status(404).json({ error: "Webhook endpoint not found" });
      return;
    }
    res.status(204).end();
  });

  router.get("/webhooks/deliveries", (_req, res) => {
    res.json({ deliveries: webhooks.listDeliveries() });
  });

  router.post("/webhooks/deliveries/:id/replay", async (req, res) => {
    const hit = webhooks.listDeliveries().find((d) => d.id === req.params.id);
    if (!hit) {
      res.status(404).json({ error: "Delivery record not found" });
      return;
    }
    const proc = signing.getProcess(hit.processKey);
    if (!proc) {
      res.status(404).json({ error: "Signing process no longer exists" });
      return;
    }
    const signedPdf =
      hit.payloadSummary.hasSignedDocument ? signing.getSignedPdf(proc.key) : null;
    const records = await webhooks.deliverEvent(proc, hit.eventType, signedPdf, {
      onlyEndpointId: hit.endpointId,
      maxAttempts: 1,
    });
    res.json({ deliveries: records });
  });

  // Built-in local Standard Webhooks sink (verifies HMAC-SHA256 over exact raw bytes!)
  router.post(
    "/webhooks/sink",
    express.raw({ type: () => true, limit: "50mb" }),
    (req, res) => {
      const raw = Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.from(typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {}));
      const entry = webhooks.recordSinkHit(req.headers, raw);
      res.status(200).json({ received: true, id: entry.id, signatureValid: entry.signatureValid });
    }
  );

  router.get("/webhooks/sink", (_req, res) => {
    res.json({ entries: webhooks.listSinkEntries() });
  });

  router.delete("/webhooks/sink", (_req, res) => {
    webhooks.clearSink();
    res.status(204).end();
  });

  return router;
}
