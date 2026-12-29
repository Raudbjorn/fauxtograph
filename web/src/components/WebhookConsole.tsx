import { useEffect, useState } from "react";
import { CheckCircle2, Plus, RefreshCw, ShieldCheck, Trash2, Webhook, XCircle } from "lucide-react";
import { api } from "../api";
import type {
  HealthResponse,
  WebhookDeliveryRecord,
  WebhookEndpoint,
  WebhookSinkEntry,
} from "../types";

interface WebhookConsoleProps {
  health: HealthResponse | null;
  onChanged: () => void;
}

export function WebhookConsole({ health, onChanged }: WebhookConsoleProps) {
  const [endpoints, setEndpoints] = useState<WebhookEndpoint[]>([]);
  const [deliveries, setDeliveries] = useState<WebhookDeliveryRecord[]>([]);
  const [sinkEntries, setSinkEntries] = useState<WebhookSinkEntry[]>([]);

  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [replayingId, setReplayingId] = useState<string | null>(null);

  const load = async () => {
    try {
      const [ep, dlv, sink] = await Promise.all([
        api.listWebhookEndpoints(),
        api.listWebhookDeliveries(),
        api.listWebhookSink(),
      ]);
      setEndpoints(ep.endpoints);
      setDeliveries(dlv.deliveries);
      setSinkEntries(sink.entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load webhooks");
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const addEndpoint = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.addWebhookEndpoint({
        name: name.trim() || "Custom Webhook",
        url: url.trim(),
        secret: secret.trim() || undefined,
      });
      setName("");
      setUrl("");
      setSecret("");
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add webhook endpoint");
    }
  };

  const addBuiltinSink = async () => {
    const sinkUrl = `${health?.publicUrl ?? window.location.origin}/api/webhooks/sink`;
    if (endpoints.some((e) => e.url === sinkUrl)) return;
    await api.addWebhookEndpoint({ name: "Built-in Local Test Sink", url: sinkUrl });
    await load();
    onChanged();
  };

  const toggleEndpoint = async (ep: WebhookEndpoint) => {
    if (ep.builtin) return;
    await api.updateWebhookEndpoint(ep.id, { enabled: !ep.enabled });
    await load();
    onChanged();
  };

  const removeEndpoint = async (ep: WebhookEndpoint) => {
    if (ep.builtin) return;
    await api.deleteWebhookEndpoint(ep.id);
    await load();
    onChanged();
  };

  const replay = async (deliveryId: string) => {
    setReplayingId(deliveryId);
    try {
      await api.replayWebhookDelivery(deliveryId);
      await load();
    } finally {
      setReplayingId(null);
    }
  };

  const clearSink = async () => {
    await api.clearWebhookSink();
    await load();
  };

  const taktikalCurl = `curl -X POST ${health?.taktikal.endpoint ?? "http://localhost:4200/api/management/signing"} \\
  -u "${health?.taktikal.companyKey ?? "fauxtograph-company"}:<SIGNING_API_KEY>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "pdfDocument": "<base64-pdf>",
    "pdfFileName": "agreement.pdf",
    "flowKey": "${health?.taktikal.flowKey ?? "fauxtograph-default-flow"}",
    "signatureLocation": "BottomLastPage",
    "createSignees": [{
      "name": "Alex Rivera",
      "email": "alex@example.com",
      "phoneNumber": "5550142",
      "signatureType": "Electronic",
      "communicationDeliveryType": "Email"
    }]
  }'`;

  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>Webhooks &amp; Taktikal-Compatible API</h1>
          <p>
            Receive signed Standard Webhooks (HMAC-SHA256) with base64 signed PDFs, or use
            Fauxtograph as a drop-in local stand-in for Taktikal&apos;s signing API.
          </p>
        </div>
        <button type="button" className="btn" onClick={() => void load()}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      {error && (
        <div className="alert alert-danger" style={{ marginBottom: 18 }}>
          {error}
        </div>
      )}

      {/* Webhook Endpoints */}
      <section className="card" style={{ marginBottom: 22 }}>
        <div className="card-header">
          <strong style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <Webhook size={16} color="#2e7e58" />
            Configured Webhook Endpoints ({endpoints.length})
          </strong>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => void addBuiltinSink()}>
            <ShieldCheck size={14} /> Register Built-in Test Sink
          </button>
        </div>
        <div className="card-body">
          <form
            onSubmit={(e) => void addEndpoint(e)}
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1.6fr 1fr auto",
              gap: 10,
              marginBottom: 16,
            }}
          >
            <input
              className="input"
              placeholder="Endpoint label"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <input
              className="input"
              required
              type="url"
              placeholder="https://example.com/webhooks/signing"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
            <input
              className="input"
              placeholder="HMAC secret (optional)"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
            <button type="submit" className="btn btn-primary">
              <Plus size={14} /> Add
            </button>
          </form>

          {endpoints.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              No webhook endpoints configured yet. Click &ldquo;Register Built-in Test Sink&rdquo;
              above to inspect HMAC-signed deliveries right here.
            </p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>URL</th>
                    <th>Status</th>
                    <th style={{ textAlign: "right" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {endpoints.map((ep) => (
                    <tr key={ep.id}>
                      <td>
                        <strong>{ep.name}</strong>
                      </td>
                      <td className="mono" style={{ fontSize: 12 }}>
                        {ep.url}
                      </td>
                      <td>
                        <span className={`badge ${ep.enabled ? "badge-ok" : "badge-draft"}`}>
                          {ep.enabled ? "Enabled" : "Paused"}
                        </span>
                      </td>
                      <td style={{ textAlign: "right" }}>
                        {!ep.builtin && (
                          <div style={{ display: "inline-flex", gap: 6 }}>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => void toggleEndpoint(ep)}
                            >
                              {ep.enabled ? "Pause" : "Enable"}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              onClick={() => void removeEndpoint(ep)}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Outgoing Delivery Log */}
      <section className="card" style={{ marginBottom: 22 }}>
        <div className="card-header">
          <strong>Outgoing Webhook Deliveries ({deliveries.length})</strong>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Event</th>
                <th>Endpoint</th>
                <th>Result</th>
                <th>Signature Header</th>
                <th style={{ textAlign: "right" }}>Replay</th>
              </tr>
            </thead>
            <tbody>
              {deliveries.length === 0 ? (
                <tr>
                  <td colSpan={6} className="muted" style={{ textAlign: "center" }}>
                    No outgoing webhook deliveries recorded yet.
                  </td>
                </tr>
              ) : (
                deliveries.map((d) => (
                  <tr key={d.id}>
                    <td className="muted" style={{ fontSize: 12 }}>
                      {new Date(d.timestamp).toLocaleTimeString()}
                    </td>
                    <td>
                      <span className="badge badge-teal">
                        {d.eventName} ({d.eventType})
                      </span>
                      {d.payloadSummary.hasSignedDocument && (
                        <span className="badge badge-ok" style={{ marginLeft: 6 }}>
                          +PDF
                        </span>
                      )}
                    </td>
                    <td className="mono" style={{ fontSize: 12 }}>
                      {d.url}
                    </td>
                    <td>
                      <span className={`badge ${d.success ? "badge-ok" : "badge-danger"}`}>
                        {d.success ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
                        HTTP {d.statusCode ?? "ERR"} ({d.attempts}x)
                      </span>
                    </td>
                    <td className="mono muted" style={{ fontSize: 11 }}>
                      {d.webhookSignature.slice(0, 24)}…
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={replayingId === d.id}
                        onClick={() => void replay(d.id)}
                      >
                        <RefreshCw size={13} /> Replay
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Built-in Test Sink Inspector */}
      <section className="card" style={{ marginBottom: 22 }}>
        <div className="card-header">
          <strong>Built-in Test Sink Captures ({sinkEntries.length})</strong>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={sinkEntries.length === 0}
            onClick={() => void clearSink()}
          >
            <Trash2 size={13} /> Clear
          </button>
        </div>
        <div className="card-body">
          {sinkEntries.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              No requests received at <code className="mono">POST /api/webhooks/sink</code> yet.
            </p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              {sinkEntries.map((entry) => (
                <div key={entry.id} className="signee-editor-card">
                  <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <span className={`badge ${entry.signatureValid ? "badge-ok" : "badge-danger"}`}>
                        {entry.signatureValid ? "HMAC-SHA256 Verified" : "Invalid Signature"}
                      </span>
                      {entry.eventType !== null && (
                        <span className="badge badge-teal">EventType {entry.eventType}</span>
                      )}
                      {entry.hasSignedDocument && (
                        <span className="badge badge-signed">Includes Signed PDF</span>
                      )}
                    </div>
                    <span className="muted" style={{ fontSize: 12 }}>
                      {new Date(entry.receivedAt).toLocaleString()}
                    </span>
                  </div>
                  <pre className="code-block">{entry.bodyPreview}</pre>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Taktikal Drop-in Quickstart */}
      <section className="card">
        <div className="card-header">
          <strong>Taktikal Drop-In Signing API Quickstart</strong>
          <span className="muted" style={{ fontSize: 12 }}>
            Standard Webhooks headers: webhook-id, webhook-timestamp, webhook-signature
          </span>
        </div>
        <div className="card-body">
          <pre className="code-block">{taktikalCurl}</pre>
        </div>
      </section>
    </div>
  );
}
