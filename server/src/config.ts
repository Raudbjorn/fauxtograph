import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

/** Minimal .env loader (does not overwrite existing environment variables). */
export function loadDotEnv(filePath = path.join(REPO_ROOT, ".env")): void {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
}

export interface AppConfig {
  port: number;
  host: string;
  publicUrl: string;
  dataDir: string;
  templatesDir: string;
  webDistDir: string;
  officeUrl: string;
  wopiFilesBaseUrl: string;
  editorSecret: string;
  signingConfirmMs: number;
  signingTimezone: string;
  signingCompanyKey: string;
  signingApiKey: string;
  signingFlowKey: string;
  webhookSignatureKey: string;
  defaultWebhookUrl: string;
  exportEnabled: boolean;
  exportDir: string;
  smtp: SmtpConfig | null;
}

export function createConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  loadDotEnv();
  const env = process.env;
  const port = Number(overrides.port ?? env.PORT ?? 4200);
  const host = overrides.host ?? env.HOST ?? "127.0.0.1";
  const publicUrl = (overrides.publicUrl ?? env.PUBLIC_URL ?? `http://localhost:${port}`).replace(
    /\/+$/,
    ""
  );
  const dataDir = path.resolve(REPO_ROOT, overrides.dataDir ?? env.DATA_DIR ?? "./data");
  const exportDir = path.resolve(
    REPO_ROOT,
    overrides.exportDir ?? env.EXPORT_DIR ?? path.join(dataDir, "exports")
  );
  const smtpHost = env.SMTP_HOST?.trim() ?? "";

  const smtp: SmtpConfig | null =
    overrides.smtp !== undefined
      ? overrides.smtp
      : smtpHost
        ? {
            host: smtpHost,
            port: Number(env.SMTP_PORT ?? 587),
            secure: env.SMTP_SECURE === "true",
            user: env.SMTP_USER || undefined,
            pass: env.SMTP_PASS || undefined,
            from: env.SMTP_FROM ?? "Fauxtograph Signing <noreply@fauxtograph.local>",
          }
        : null;

  return {
    port,
    host,
    publicUrl,
    dataDir,
    templatesDir: overrides.templatesDir ?? path.join(REPO_ROOT, "server", "templates"),
    webDistDir: overrides.webDistDir ?? path.join(REPO_ROOT, "web", "dist"),
    officeUrl: (overrides.officeUrl ?? env.OFFICE_URL ?? "http://127.0.0.1:9980").replace(
      /\/+$/,
      ""
    ),
    wopiFilesBaseUrl: (
      overrides.wopiFilesBaseUrl ??
      env.WOPI_FILES_BASE_URL ??
      `http://127.0.0.1:${port}/api/wopi/files`
    ).replace(/\/+$/, ""),
    editorSecret: overrides.editorSecret ?? env.EDITOR_SECRET ?? "fauxtograph-dev-editor-secret",
    signingConfirmMs: Number(overrides.signingConfirmMs ?? env.SIGNING_CONFIRM_MS ?? 4000),
    signingTimezone: overrides.signingTimezone ?? env.SIGNING_TIMEZONE ?? "UTC",
    signingCompanyKey:
      overrides.signingCompanyKey ??
      env.SIGNING_COMPANY_KEY ??
      env.TAKTIKAL_SIGNING_COMPANY_KEY ??
      "fauxtograph-company",
    signingApiKey:
      overrides.signingApiKey ??
      env.SIGNING_API_KEY ??
      env.TAKTIKAL_SIGNING_API_KEY ??
      "fauxtograph-api-key",
    signingFlowKey:
      overrides.signingFlowKey ??
      env.SIGNING_FLOW_KEY ??
      env.TAKTIKAL_SIGNING_FLOW_KEY ??
      "fauxtograph-default-flow",
    webhookSignatureKey:
      overrides.webhookSignatureKey ??
      env.WEBHOOK_SIGNATURE_KEY ??
      env.TAKTIKAL_WEBHOOK_SIGNATURE_KEY ??
      "fauxtograph-webhook-secret",
    defaultWebhookUrl: (overrides.defaultWebhookUrl ?? env.SIGNING_WEBHOOK_URL ?? "").trim(),
    exportEnabled: overrides.exportEnabled ?? env.EXPORT_ENABLED !== "false",
    exportDir,
    smtp,
  };
}
