import { useState } from "react";
import { Plus, Send, Trash2 } from "lucide-react";
import type {
  DeliveryChannel,
  HealthResponse,
  SignatureLocation,
  SigningMethod,
} from "../types";

export interface SigneeDraft {
  name: string;
  email: string;
  phoneNumber: string;
  ssn: string;
  reason: string;
  signingMethod: SigningMethod;
  communicationDeliveryType: "Email" | "None";
}

export interface SigningSubmission {
  senderName: string;
  signInOrder: boolean;
  signatureLocation: SignatureLocation;
  includeEvidencePage: boolean;
  applyCryptographicSeal: boolean;
  consentPrompts: string[];
  deliveryChannels: DeliveryChannel[];
  signees: SigneeDraft[];
}

interface SigningSetupProps {
  defaultSenderName: string;
  health: HealthResponse | null;
  sending: boolean;
  onBack: () => void;
  onSubmit: (payload: SigningSubmission) => void;
}

const DELIVERY_OPTIONS: { id: DeliveryChannel; label: string; desc: string }[] = [
  { id: "inbox", label: "Built-in Mock Inbox", desc: "Invite + signed PDF attachment in /inbox" },
  {
    id: "direct-link",
    label: "Direct Links & QR Codes",
    desc: "Shareable signing & signed PDF links",
  },
  { id: "webhook", label: "Standard Webhooks", desc: "HMAC-SHA256 events with base64 PDF" },
  { id: "export-dir", label: "Local Export Folder", desc: "Writes PDF + .audit.json to disk" },
  { id: "smtp", label: "Real SMTP Email", desc: "Sends real email when SMTP_HOST is set" },
];

export function SigningSetup({
  defaultSenderName,
  health,
  sending,
  onBack,
  onSubmit,
}: SigningSetupProps) {
  const [senderName, setSenderName] = useState(defaultSenderName || "Fauxtograph");
  const [signInOrder, setSignInOrder] = useState(false);
  const [signatureLocation, setSignatureLocation] = useState<SignatureLocation>("BottomLastPage");
  const [includeEvidencePage, setIncludeEvidencePage] = useState(true);
  const [applyCryptographicSeal, setApplyCryptographicSeal] = useState(true);
  const [consentText, setConsentText] = useState(
    "I have reviewed the document above and agree to sign it electronically."
  );
  const [channels, setChannels] = useState<DeliveryChannel[]>([
    "inbox",
    "direct-link",
    "webhook",
    "export-dir",
  ]);
  const [signees, setSignees] = useState<SigneeDraft[]>([
    {
      name: "Alex Rivera",
      email: "alex.rivera@example.com",
      phoneNumber: "555-0142",
      ssn: "",
      reason: "Agreement approval",
      signingMethod: "phone-eid",
      communicationDeliveryType: "Email",
    },
  ]);
  const [validationError, setValidationError] = useState<string | null>(null);

  const updateSignee = (idx: number, patch: Partial<SigneeDraft>) => {
    setSignees((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  const addSignee = () => {
    setSignees((prev) => [
      ...prev,
      {
        name: "",
        email: "",
        phoneNumber: "555-0199",
        ssn: "",
        reason: "Counter-signature",
        signingMethod: "draw",
        communicationDeliveryType: "Email",
      },
    ]);
  };

  const removeSignee = (idx: number) => {
    setSignees((prev) => prev.filter((_, i) => i !== idx));
  };

  const toggleChannel = (ch: DeliveryChannel) => {
    setChannels((prev) => (prev.includes(ch) ? prev.filter((c) => c !== ch) : [...prev, ch]));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    for (const [idx, s] of signees.entries()) {
      if (!s.name.trim() || !s.email.trim()) {
        setValidationError(`Signatory #${idx + 1} requires both a name and an email address.`);
        return;
      }
    }
    if (channels.length === 0) {
      setValidationError("Select at least one delivery mechanism.");
      return;
    }
    setValidationError(null);
    const consentPrompts = consentText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    onSubmit({
      senderName: senderName.trim() || "Fauxtograph",
      signInOrder,
      signatureLocation,
      includeEvidencePage,
      applyCryptographicSeal,
      consentPrompts,
      deliveryChannels: channels,
      signees,
    });
  };

  return (
    <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {validationError && <div className="alert alert-danger">{validationError}</div>}

      <div>
        <div className="section-heading">Signatories ({signees.length})</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {signees.map((s, idx) => (
            <div key={idx} className="signee-editor-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong style={{ fontSize: 13 }}>Signatory #{idx + 1}</strong>
                {signees.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => removeSignee(idx)}
                  >
                    <Trash2 size={14} /> Remove
                  </button>
                )}
              </div>
              <div className="form-grid">
                <div className="field-group">
                  <label>Full Name *</label>
                  <input
                    className="input"
                    required
                    value={s.name}
                    placeholder="Jordan Taylor"
                    onChange={(e) => updateSignee(idx, { name: e.target.value })}
                  />
                </div>
                <div className="field-group">
                  <label>Email *</label>
                  <input
                    className="input"
                    type="email"
                    required
                    value={s.email}
                    placeholder="jordan@example.com"
                    onChange={(e) => updateSignee(idx, { email: e.target.value })}
                  />
                </div>
                <div className="field-group">
                  <label>Simulated Signing Flow</label>
                  <select
                    className="select"
                    value={s.signingMethod}
                    onChange={(e) =>
                      updateSignee(idx, { signingMethod: e.target.value as SigningMethod })
                    }
                  >
                    <option value="phone-eid">Simulated Mobile e-ID (4-digit code)</option>
                    <option value="draw">Draw / Type Signature</option>
                    <option value="click">One-Click Confirmation</option>
                  </select>
                </div>
                <div className="field-group">
                  <label>Phone Number (optional)</label>
                  <input
                    className="input"
                    value={s.phoneNumber}
                    placeholder="555-0142"
                    onChange={(e) => updateSignee(idx, { phoneNumber: e.target.value })}
                  />
                </div>
                <div className="field-group">
                  <label>Personal ID / SSN (optional)</label>
                  <input
                    className="input"
                    value={s.ssn}
                    placeholder="Optional ID stamped on signature"
                    onChange={(e) => updateSignee(idx, { ssn: e.target.value })}
                  />
                </div>
                <div className="field-group">
                  <label>Signature Reason</label>
                  <input
                    className="input"
                    value={s.reason}
                    placeholder="Document approval"
                    onChange={(e) => updateSignee(idx, { reason: e.target.value })}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="btn btn-sm"
          style={{ marginTop: 10 }}
          onClick={addSignee}
        >
          <Plus size={14} /> Add Another Signatory
        </button>
      </div>

      <div>
        <div className="section-heading">Signature &amp; Seal Options</div>
        <div className="form-grid">
          <div className="field-group">
            <label>Sender / Organization Name</label>
            <input
              className="input"
              value={senderName}
              onChange={(e) => setSenderName(e.target.value)}
            />
          </div>
          <div className="field-group">
            <label>Visual Stamp Placement</label>
            <select
              className="select"
              value={signatureLocation}
              onChange={(e) => setSignatureLocation(e.target.value as SignatureLocation)}
            >
              <option value="BottomLastPage">Bottom of Last Page</option>
              <option value="TopFirstPage">Top of First Page</option>
            </select>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 12 }}>
          {signees.length > 1 && (
            <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={signInOrder}
                onChange={(e) => setSignInOrder(e.target.checked)}
              />
              <span>Enforce sequential signing order (signatory #2 waits for #1)</span>
            </label>
          )}
          <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={includeEvidencePage}
              onChange={(e) => setIncludeEvidencePage(e.target.checked)}
            />
            <span>Append Signing Certificate &amp; Audit Trail page to the PDF</span>
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={applyCryptographicSeal}
              onChange={(e) => setApplyCryptographicSeal(e.target.checked)}
            />
            <span>Apply cryptographic CMS/CAdES digital seal (local Fauxtograph Demo CA)</span>
          </label>
        </div>

        <div className="field-group" style={{ marginTop: 12 }}>
          <label>Consent Checkboxes (one per line)</label>
          <textarea
            className="textarea"
            rows={2}
            value={consentText}
            onChange={(e) => setConsentText(e.target.value)}
          />
        </div>
      </div>

      <div>
        <div className="section-heading">Post-Signing Delivery Mechanisms</div>
        <div className="channel-grid">
          {DELIVERY_OPTIONS.map((opt) => {
            const checked = channels.includes(opt.id);
            const smtpUnset = opt.id === "smtp" && !health?.office.smtpConfigured;
            return (
              <label key={opt.id} className={`channel-toggle ${checked ? "checked" : ""}`}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleChannel(opt.id)}
                />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 12.5 }}>{opt.label}</div>
                  <div className="muted" style={{ fontSize: 11.5 }}>
                    {smtpUnset ? "Set SMTP_HOST in .env to send real mail" : opt.desc}
                  </div>
                </div>
              </label>
            );
          })}
        </div>
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, paddingTop: 8 }}>
        <button type="button" className="btn" onClick={onBack}>
          Back to Document
        </button>
        <button type="submit" className="btn btn-primary btn-lg" disabled={sending}>
          <Send size={15} />
          {sending ? "Creating Signing Process…" : "Start Signing Flow"}
        </button>
      </div>
    </form>
  );
}
