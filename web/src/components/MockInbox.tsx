import { useEffect, useState } from "react";
import { FileText, Search, Trash2 } from "lucide-react";
import { api } from "../api";
import type { InboxMessage } from "../types";

interface MockInboxProps {
  onChanged: () => void;
}

function initials(name: string) {
  return name
    .split(/[\s.@]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

function formatTime(iso: string) {
  const date = new Date(iso);
  const now = new Date();
  const clock = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  return date.toDateString() === now.toDateString()
    ? clock
    : `${date.toLocaleDateString()} ${clock}`;
}

export function MockInbox({ onChanged }: MockInboxProps) {
  const [messages, setMessages] = useState<InboxMessage[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [blobUrls, setBlobUrls] = useState<Record<string, string>>({});

  const load = async () => {
    try {
      const res = await api.listInbox();
      setMessages(res.messages);
      if (selectedId && !res.messages.some((m) => m.id === selectedId)) {
        setSelectedId(null);
      }
    } catch {
      // Ignore transient poll errors
    }
  };

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 2000);
    return () => clearInterval(timer);
  }, []);

  const filtered = messages.filter((m) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    const hay = [
      m.subject,
      m.from.name ?? "",
      m.from.email,
      ...m.to.map((r) => `${r.name ?? ""} ${r.email}`),
    ]
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });

  const active = messages.find((m) => m.id === selectedId) ?? filtered[0] ?? null;

  // Build Object URLs for PDF attachments on the currently open message.
  useEffect(() => {
    if (!active) return undefined;
    const nextUrls: Record<string, string> = {};
    for (const [idx, att] of active.attachments.entries()) {
      const bytes = Uint8Array.from(atob(att.content), (c) => c.charCodeAt(0));
      nextUrls[`${active.id}-${idx}`] = URL.createObjectURL(new Blob([bytes], { type: att.type }));
    }
    setBlobUrls(nextUrls);
    return () => {
      Object.values(nextUrls).forEach((u) => URL.revokeObjectURL(u));
    };
  }, [active?.id]);

  const clearAll = async () => {
    if (!confirm("Clear all messages in the local mock inbox?")) return;
    await api.clearInbox();
    setMessages([]);
    setSelectedId(null);
    onChanged();
  };

  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>Local Mock Inbox</h1>
          <p>
            Captures every signing invitation and signed-copy email (with PDF attachments) sent by
            Fauxtograph.
          </p>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <div style={{ position: "relative" }}>
            <Search
              size={14}
              style={{ position: "absolute", left: 10, top: 11, color: "var(--muted)" }}
            />
            <input
              className="input"
              type="search"
              placeholder="Search recipient or subject…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ paddingLeft: 32, width: 250 }}
            />
          </div>
          <button
            type="button"
            className="btn btn-danger"
            disabled={messages.length === 0}
            onClick={() => void clearAll()}
          >
            <Trash2 size={14} /> Clear Inbox
          </button>
        </div>
      </div>

      <div className="inbox-layout">
        <nav className="inbox-list" aria-label="Captured emails">
          {filtered.length === 0 ? (
            <div className="card card-body muted" style={{ textAlign: "center", padding: 36 }}>
              {search ? "No matching emails" : "No emails captured yet"}
            </div>
          ) : (
            filtered.map((msg) => {
              const recipient = msg.to[0];
              const isOpen = active?.id === msg.id;
              return (
                <button
                  key={msg.id}
                  type="button"
                  className={`inbox-row ${isOpen ? "active" : ""}`}
                  onClick={() => setSelectedId(msg.id)}
                >
                  <span className="inbox-avatar">
                    {initials(msg.from.name || msg.from.email)}
                  </span>
                  <span
                    className="muted"
                    style={{
                      fontSize: 12.5,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    To: {recipient?.name || recipient?.email}
                  </span>
                  <span className="muted" style={{ fontSize: 11.5 }}>
                    {formatTime(msg.datetime)}
                  </span>
                  <span
                    style={{
                      gridColumn: "2 / -1",
                      fontWeight: 600,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {msg.subject}
                  </span>
                </button>
              );
            })
          )}
        </nav>

        <article className="inbox-pane">
          {!active ? (
            <div className="muted" style={{ display: "grid", placeItems: "center", height: "100%" }}>
              Select an email to inspect it
            </div>
          ) : (
            <>
              <h2 style={{ margin: "0 0 14px", fontSize: 20 }}>{active.subject}</h2>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  paddingBottom: 14,
                  marginBottom: 18,
                  borderBottom: "1px solid var(--line)",
                  gap: 12,
                }}
              >
                <div>
                  <strong>{active.from.name || active.from.email}</strong>
                  <div className="muted" style={{ fontSize: 12.5 }}>
                    {active.from.email} → {active.to.map((r) => r.email).join(", ")}
                  </div>
                </div>
                <span className="muted" style={{ fontSize: 12.5 }}>
                  {new Date(active.datetime).toLocaleString()}
                </span>
              </div>

              <iframe
                title="Email content"
                className="inbox-frame"
                sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
                srcDoc={`<base target="_blank"><style>body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1e293b}</style>${
                  active.html ?? `<pre style="white-space:pre-wrap">${active.text ?? ""}</pre>`
                }`}
                onLoad={(e) => {
                  const frame = e.currentTarget;
                  const h = frame.contentDocument?.documentElement?.scrollHeight;
                  if (h) frame.style.height = `${h + 16}px`;
                }}
              />

              {active.attachments.length > 0 && (
                <div style={{ marginTop: 22, paddingTop: 16, borderTop: "1px solid var(--line)" }}>
                  <div className="section-heading" style={{ marginTop: 0 }}>
                    Attachments ({active.attachments.length})
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                    {active.attachments.map((att, idx) => {
                      const url = blobUrls[`${active.id}-${idx}`];
                      const kb = Math.max(1, Math.round((att.content.length * 0.75) / 1024));
                      return (
                        <a
                          key={idx}
                          className="attachment-chip"
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <FileText size={18} color="#2e7e58" />
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 13 }}>{att.filename}</div>
                            <div className="muted" style={{ fontSize: 11.5 }}>
                              PDF • {kb} KB
                            </div>
                          </div>
                        </a>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </article>
      </div>
    </div>
  );
}
