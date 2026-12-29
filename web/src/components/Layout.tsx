import type { ReactNode } from "react";
import { FileText, Inbox, Webhook } from "lucide-react";
import type { HealthResponse } from "../types";
import { Logo } from "./Logo";

interface LayoutProps {
  path: string;
  onNavigate: (to: string) => void;
  health: HealthResponse | null;
  children: ReactNode;
}

export function Layout({ path, onNavigate, health, children }: LayoutProps) {
  const link = (to: string, e: React.MouseEvent) => {
    e.preventDefault();
    onNavigate(to);
  };

  const isDocs = path === "/" || path.startsWith("/documents/") || path.startsWith("/signing/");
  const isInbox = path.startsWith("/inbox");
  const isWebhooks = path.startsWith("/webhooks");

  const office = health?.office;
  const officeLabel = !office
    ? "Connecting…"
    : office.collaboraAvailable
      ? "Collabora Editor Live"
      : office.localSofficeAvailable
        ? "Local LibreOffice PDF"
        : "Office Converter Offline";

  return (
    <div className="app-shell">
      <header className="topbar">
        <a href="/" className="brand-link" onClick={(e) => link("/", e)}>
          <Logo size={26} />
          <span>Fauxtograph</span>
          <span className="brand-tag">Sandbox</span>
        </a>

        <nav className="nav-links" aria-label="Main navigation">
          <a
            href="/"
            className={`nav-link ${isDocs ? "active" : ""}`}
            onClick={(e) => link("/", e)}
          >
            <FileText size={15} />
            <span>Documents</span>
          </a>
          <a
            href="/inbox"
            className={`nav-link ${isInbox ? "active" : ""}`}
            onClick={(e) => link("/inbox", e)}
          >
            <Inbox size={15} />
            <span>Mock Inbox</span>
            {health && health.stats.inboxCount > 0 && (
              <span className="nav-count">{health.stats.inboxCount}</span>
            )}
          </a>
          <a
            href="/webhooks"
            className={`nav-link ${isWebhooks ? "active" : ""}`}
            onClick={(e) => link("/webhooks", e)}
          >
            <Webhook size={15} />
            <span>Webhooks &amp; API</span>
            {health && health.stats.webhookEndpoints > 0 && (
              <span className="nav-count">{health.stats.webhookEndpoints}</span>
            )}
          </a>
        </nav>

        <div className="topbar-right">
          <span
            className="status-pill"
            title={
              office?.collaboraAvailable
                ? `Connected to Collabora Online at ${office.collaboraUrl}`
                : "Start Collabora Online with `docker compose up -d office` for in-browser word processing"
            }
          >
            <span
              className={`status-dot ${
                office?.collaboraAvailable
                  ? "ok"
                  : office?.localSofficeAvailable
                    ? "warn"
                    : ""
              }`}
            />
            {officeLabel}
          </span>
        </div>
      </header>
      <main style={{ flex: 1 }}>{children}</main>
    </div>
  );
}
