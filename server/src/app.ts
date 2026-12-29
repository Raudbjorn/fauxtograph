import fs from "node:fs";
import path from "node:path";
import express from "express";
import { createConfig, type AppConfig } from "./config.js";
import { createOfficeHttpProxy } from "./proxy/officeProxy.js";
import { createDocumentsRouter } from "./routes/documents.js";
import { createInboxRouters } from "./routes/inbox.js";
import { createSigningRouters } from "./routes/signing.js";
import { createWebhooksRouter } from "./routes/webhooks.js";
import { createWopiRouter } from "./routes/wopi.js";
import { ensureSigningCerts } from "./services/certs.js";
import { DeliveryService } from "./services/deliveryService.js";
import { DocumentService } from "./services/documentService.js";
import { InboxService } from "./services/inboxService.js";
import { isCollaboraAvailable, isLocalSofficeAvailable } from "./services/officeConverter.js";
import { SigningService } from "./services/signingService.js";
import { WebhookService } from "./services/webhookService.js";
import { DataStore } from "./store.js";
import type { OfficeStatus } from "./types.js";

export interface FauxtographApp {
  app: express.Express;
  config: AppConfig;
  store: DataStore;
  documents: DocumentService;
  signing: SigningService;
  delivery: DeliveryService;
  inbox: InboxService;
  webhooks: WebhookService;
  dispose: () => void;
}

export function createApp(overrides: Partial<AppConfig> = {}): FauxtographApp {
  const config = createConfig(overrides);
  const store = new DataStore(config.dataDir, config.exportDir);
  ensureSigningCerts(store.certsDir);

  const inbox = new InboxService(store);
  const webhooks = new WebhookService(store, config);
  const delivery = new DeliveryService(store, config, inbox, webhooks);
  const signing = new SigningService(store, config, delivery, webhooks);
  const documents = new DocumentService(store, config);

  const app = express();
  app.disable("x-powered-by");

  // Same-origin Collabora Online HTTP proxy (must run before body parsers!).
  if (config.officeUrl) {
    const officeProxy = createOfficeHttpProxy(config.officeUrl);
    app.use("/browser", officeProxy);
    app.use("/cool", officeProxy);
  }

  // Raw-body routes (WOPI PutFile + Webhook Sink) mount before express.json().
  app.use("/api/wopi", createWopiRouter(documents, config));
  app.use("/api", (req, res, next) => {
    if (req.method === "POST" && req.path === "/webhooks/sink") {
      next();
      return;
    }
    express.json({ limit: "50mb" })(req, res, next);
  });

  // Health & runtime capabilities
  app.get("/api/health", async (_req, res) => {
    const [collaboraAvailable, localSofficeAvailable] = await Promise.all([
      isCollaboraAvailable(config.officeUrl),
      isLocalSofficeAvailable(),
    ]);
    const office: OfficeStatus = {
      collaboraAvailable,
      collaboraUrl: config.officeUrl,
      localSofficeAvailable,
      conversionMode: collaboraAvailable
        ? "collabora"
        : localSofficeAvailable
          ? "soffice"
          : "unavailable",
      smtpConfigured: Boolean(config.smtp),
      exportEnabled: config.exportEnabled,
      exportDir: store.exportsDir,
    };
    res.json({
      ok: true,
      publicUrl: config.publicUrl,
      office,
      taktikal: {
        endpoint: `${config.publicUrl}/api/management/signing`,
        companyKey: config.signingCompanyKey,
        flowKey: config.signingFlowKey,
      },
      stats: {
        documents: documents.listDocuments().length,
        processes: signing.listProcesses().length,
        inboxCount: inbox.listMessages().length,
        webhookEndpoints: webhooks.listEndpoints().filter((e) => e.enabled).length,
      },
    });
  });

  // API routers
  app.use("/api", createDocumentsRouter(documents, signing, config));
  const { apiRouter: signingApi, signeeRouter } = createSigningRouters({
    signing,
    delivery,
    store,
    config,
  });
  app.use("/api", signingApi);

  const { apiRouter: inboxApi, sendgridRouter } = createInboxRouters(inbox);
  app.use("/api", inboxApi);
  app.use("/v3", express.json({ limit: "50mb" }), sendgridRouter);

  app.use("/api", createWebhooksRouter(webhooks, signing));

  // Signee interactive portal endpoints & Taktikal direct PDF download
  app.use("/", express.json({ limit: "5mb" }), signeeRouter);

  // Serve built React frontend (when built in web/dist) with SPA fallback
  const indexHtml = path.join(config.webDistDir, "index.html");
  if (fs.existsSync(config.webDistDir)) {
    app.use(express.static(config.webDistDir));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api/") || req.path.startsWith("/v3/")) {
        next();
        return;
      }
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        next();
      }
    });
  }

  return {
    app,
    config,
    store,
    documents,
    signing,
    delivery,
    inbox,
    webhooks,
    dispose: () => signing.dispose(),
  };
}
