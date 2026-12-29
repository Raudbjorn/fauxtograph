import { useState } from "react";
import {
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FolderCheck,
  Mail,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { api, qrImageUrl } from "../api";
import type { DeliveryChannel, SealVerificationResult, SigningProcessView } from "../types";

interface SigningStatusProps {
  process: SigningProcessView;
  seal: SealVerificationResult | null;
  onRefresh: () => Promise<void>;
  onNavigate: (to: string) => void;
}

export function SigningStatus({ process, seal, onRefresh, onNavigate }: SigningStatusProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [qrKey, setQrKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const isCompleted = process.status === "Completed";

  const copy = async (text: string, id: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const redeliver = async (channels?: DeliveryChannel[], signeeKey?: string) => {
    setBusy("Redelivering…");
    setNotice(null);
    try {
      await api.redeliverProcess(process.key, { channels, signeeKey });
      await onRefresh();
      setNotice("Signed document delivery triggered.");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Delivery failed");
    } finally {
      setBusy(null);
    }
  };

  const cancelProcess = async () => {
    if (!confirm("Cancel this signing process and reopen the draft?")) return;
    setBusy("Canceling…");
    try {
      await api.cancelProcess(process.key);
      await onRefresh();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {notice && <div className="alert alert-info">{notice}</div>}

      {/* Cryptographic Seal Card (shown when completed) */}
      {isCompleted && seal && (
        <div className={`alert ${seal.valid ? "alert-ok" : "alert-warn"}`}>
          {seal.valid ? <ShieldCheck size={20} style={{ flexShrink: 0 }} /> : <ShieldAlert size={20} />}
          <div style={{ minWidth: 0 }}>
            <strong>
              {seal.valid
                ? "Cryptographic CMS/CAdES Seal Verified"
                : seal.sealed
                  ? "Seal Warning"
                  : "Document Signed (Unsealed)"}
            </strong>
            <div style={{ fontSize: 12.5, marginTop: 2 }}>{seal.detail}</div>
            {seal.signer && (
              <div className="mono" style={{ fontSize: 11.5, marginTop: 4, opacity: 0.9 }}>
                Signer: {seal.signer}
              </div>
            )}
            <div className="mono" style={{ fontSize: 11, marginTop: 3, wordBreak: "break-all" }}>
              Signed SHA-256: {seal.pdfSha256}
            </div>
          </div>
        </div>
      )}

      {/* Quick actions bar */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {isCompleted ? (
          <>
            <a
              className="btn btn-primary"
              href={`/api/signing/${process.key}/signed.pdf`}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Download size={14} /> Download Signed PDF
            </a>
            <button
              type="button"
              className="btn"
              disabled={Boolean(busy)}
              onClick={() => void redeliver(["inbox"])}
            >
              <Mail size={14} /> Resend to Inbox
            </button>
            <button
              type="button"
              className="btn"
              disabled={Boolean(busy)}
              onClick={() => void redeliver(["webhook"])}
            >
              <RefreshCw size={14} /> Replay Webhook
            </button>
            <button
              type="button"
              className="btn"
              disabled={Boolean(busy)}
              onClick={() => void redeliver(["export-dir"])}
            >
              <FolderCheck size={14} /> Re-Export File
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn" onClick={() => void onRefresh()}>
              <RefreshCw size={14} /> Refresh Status
            </button>
            <button type="button" className="btn" onClick={() => onNavigate("/inbox")}>
              <Mail size={14} /> Open Mock Inbox
            </button>
            {process.status !== "Canceled" && (
              <button
                type="button"
                className="btn btn-danger"
                disabled={Boolean(busy)}
                onClick={() => void cancelProcess()}
              >
                <XCircle size={14} /> Cancel &amp; Reopen Draft
              </button>
            )}
          </>
        )}
      </div>

      {/* Signatories & Links / QR codes */}
      <div>
        <div className="section-heading">
          Signatories ({process.signees.filter((s) => s.signed).length}/{process.signees.length}{" "}
          signed)
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {process.signees.map((s, idx) => {
            const targetUrl = isCompleted ? s.downloadUrl : s.signingUrl;
            const showQr = qrKey === s.key;
            return (
              <div key={s.key} className="signee-editor-card">
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      {process.signInOrder ? `${idx + 1}. ` : ""}
                      {s.name}
                    </div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {s.email}
                      {s.phoneNumber ? ` • ${s.phoneNumber}` : ""} • {s.signingMethod}
                    </div>
                  </div>
                  <div>
                    {s.signed ? (
                      <span className="badge badge-signed">
                        <CheckCircle2 size={12} /> Signed
                      </span>
                    ) : s.waitingForTurn ? (
                      <span className="badge badge-draft">
                        <Clock size={12} /> Waiting turn
                      </span>
                    ) : (
                      <span className="badge badge-sent">
                        <Clock size={12} /> Awaiting signature
                      </span>
                    )}
                  </div>
                </div>

                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {!s.signed && process.status !== "Canceled" && (
                    <a
                      className="btn btn-sm btn-primary"
                      href={`/s/${process.key}/${s.key}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <ExternalLink size={13} /> Open Signing Page
                    </a>
                  )}
                  {isCompleted && (
                    <a
                      className="btn btn-sm btn-primary"
                      href={s.downloadUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Download size={13} /> Signee Download Link
                    </a>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void copy(targetUrl, s.key)}
                  >
                    <Copy size={13} />
                    {copiedKey === s.key
                      ? "Copied!"
                      : isCompleted
                        ? "Copy Download Link"
                        : "Copy Signing Link"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setQrKey(showQr ? null : s.key)}
                  >
                    <QrCode size={13} /> {showQr ? "Hide QR" : "QR Code"}
                  </button>
                </div>

                {showQr && (
                  <div className="qr-box">
                    <img src={qrImageUrl(targetUrl)} alt={`QR code for ${s.name}`} />
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ fontSize: 12.5 }}>
                        {isCompleted ? "Direct Signed PDF Download" : "Sign on Another Device"}
                      </strong>
                      <div
                        className="mono muted"
                        style={{ fontSize: 11, wordBreak: "break-all", marginTop: 4 }}
                      >
                        {targetUrl}
                      </div>
                    </div>
                  </div>
                )}

                {s.signedAt && (
                  <div className="muted" style={{ fontSize: 11.5 }}>
                    Signed at {new Date(s.signedAt).toLocaleString()}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Local export file info */}
      {process.exportPath && (
        <div className="alert alert-info">
          <FolderCheck size={17} style={{ flexShrink: 0 }} />
          <div style={{ minWidth: 0 }}>
            <strong>Exported to Local Output Directory</strong>
            <div className="mono" style={{ fontSize: 11.5, wordBreak: "break-all", marginTop: 3 }}>
              {process.exportPath}
            </div>
          </div>
        </div>
      )}

      {/* Delivery Log */}
      <div>
        <div className="section-heading">Delivery Audit Log ({process.deliveries.length})</div>
        <div className="card">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Phase</th>
                  <th>Channel</th>
                  <th>Status</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {process.deliveries.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="muted" style={{ textAlign: "center" }}>
                      No delivery events recorded yet.
                    </td>
                  </tr>
                ) : (
                  [...process.deliveries].reverse().map((d) => (
                    <tr key={d.id}>
                      <td style={{ fontSize: 12 }}>{d.phase}</td>
                      <td>
                        <span className="badge badge-draft">{d.channel}</span>
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            d.status === "sent"
                              ? "badge-ok"
                              : d.status === "failed"
                                ? "badge-danger"
                                : "badge-warn"
                          }`}
                        >
                          {d.status}
                        </span>
                      </td>
                      <td
                        className="mono muted"
                        style={{ fontSize: 11.5, maxWidth: 260, wordBreak: "break-all" }}
                      >
                        {d.detail}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
