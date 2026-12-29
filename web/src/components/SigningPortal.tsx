import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Clock, Download, Eraser, PenTool, Shield, Smartphone, Zap } from "lucide-react";
import { api, qrImageUrl } from "../api";
import type { SigneePortalData, SigningMethod } from "../types";
import { Logo } from "./Logo";

interface SigningPortalProps {
  processKey: string;
  signeeKey: string;
}

type Step = "loading" | "error" | "waiting-turn" | "greeting" | "document" | "sign" | "code" | "done";

const ERROR_COPY: Record<string, [string, string]> = {
  process_not_found: [
    "Signing Request Not Found",
    "This link is invalid or the signing process no longer exists.",
  ],
  process_expired: [
    "Signing Link Expired",
    "This signing link has passed its expiration date. Contact the sender for a new link.",
  ],
  process_canceled: [
    "Signing Process Canceled",
    "The sender canceled this signing request.",
  ],
};

export function SigningPortal({ processKey, signeeKey }: SigningPortalProps) {
  const [step, setStep] = useState<Step>("loading");
  const [info, setInfo] = useState<SigneePortalData | null>(null);
  const [errorCode, setErrorCode] = useState<string>("");
  const [formError, setFormError] = useState<string>("");

  const [checkedConsent, setCheckedConsent] = useState<boolean[]>([]);
  const [method, setMethod] = useState<SigningMethod>("phone-eid");
  const [phone, setPhone] = useState("");
  const [controlCode, setControlCode] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Draw / Type signature state
  const [drawTab, setDrawTab] = useState<"draw" | "type">("draw");
  const [typedName, setTypedName] = useState("");
  const [hasDrawn, setHasDrawn] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);

  const [completed, setCompleted] = useState(false);
  const [progressCounts, setProgressCounts] = useState<{ signed: number; total: number }>({
    signed: 0,
    total: 1,
  });

  const loadData = useCallback(async () => {
    try {
      const data = await api.getSigneeData(processKey, signeeKey);
      setInfo(data);
      setMethod(data.signingMethod);
      setPhone(data.phoneNumber || "555-0142");
      setTypedName(data.name);
      setCheckedConsent(data.consentPrompts.map(() => false));
      setCompleted(data.completed);
      setProgressCounts({
        signed: data.signeesProgress.filter((s) => s.signed).length,
        total: data.signeesProgress.length,
      });
      if (data.signed) setStep("done");
      else if (data.waitingForTurn) setStep("waiting-turn");
      else setStep("greeting");
    } catch (err) {
      const code = (err as { code?: string })?.code ?? "unknown";
      setErrorCode(code);
      setStep("error");
    }
  }, [processKey, signeeKey]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Poll status while waiting for simulated phone confirmation OR while waiting for other signees.
  useEffect(() => {
    if (step !== "code" && !(step === "done" && !completed)) return undefined;
    let active = true;
    const poll = async () => {
      try {
        const st = await api.getSigneeStatus(processKey, signeeKey);
        if (!active) return;
        setProgressCounts({ signed: st.signedCount, total: st.totalSignees });
        if (st.completed) setCompleted(true);
        if (step === "code" && st.signed) {
          setStep("done");
        }
      } catch {
        // Retry next tick
      }
    };
    const timer = setInterval(() => void poll(), 900);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [step, completed, processKey, signeeKey]);

  // Canvas drawing handlers
  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const scaleX = e.currentTarget.width / rect.width;
    const scaleY = e.currentTarget.height / rect.height;
    return { x: (e.clientX - rect.left) * scaleX, y: (e.clientY - rect.top) * scaleY };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    canvas.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const pt = getPoint(e);
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 2.6;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const pt = getPoint(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    setHasDrawn(true);
  };

  const onPointerUp = () => {
    drawingRef.current = false;
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      setHasDrawn(false);
    }
  };

  const submitPhoneSign = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");
    setSubmitting(true);
    try {
      const res = await api.startSign(processKey, signeeKey, {
        method: "phone-eid",
        phoneNumber: phone,
      });
      if (res.signed) {
        setCompleted(res.completed);
        setStep("done");
      } else {
        setControlCode(res.controlCode ?? "0000");
        setStep("code");
      }
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === "already_signed") setStep("done");
      else if (code === "invalid_phone") setFormError("Enter a valid phone number (at least 7 digits).");
      else setFormError("Could not start signing request. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const submitDrawSign = async () => {
    setFormError("");
    setSubmitting(true);
    try {
      const payload =
        drawTab === "draw"
          ? {
              method: "draw" as const,
              signatureImageDataUrl: hasDrawn ? canvasRef.current?.toDataURL("image/png") : undefined,
            }
          : { method: "draw" as const, typedSignature: typedName.trim() };

      if (drawTab === "draw" && !hasDrawn) {
        setFormError("Please draw your signature above before continuing.");
        setSubmitting(false);
        return;
      }
      if (drawTab === "type" && !typedName.trim()) {
        setFormError("Please type your signature name.");
        setSubmitting(false);
        return;
      }
      const res = await api.startSign(processKey, signeeKey, payload);
      setCompleted(res.completed);
      setStep("done");
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to save signature");
    } finally {
      setSubmitting(false);
    }
  };

  const submitQuickSign = async () => {
    setFormError("");
    setSubmitting(true);
    try {
      const res = await api.startSign(processKey, signeeKey, { method: "click" });
      setCompleted(res.completed);
      setStep("done");
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to confirm signature");
    } finally {
      setSubmitting(false);
    }
  };

  const approvePhoneNow = async () => {
    setSubmitting(true);
    try {
      const res = await api.approveSignNow(processKey, signeeKey);
      setCompleted(res.completed);
      setStep("done");
    } finally {
      setSubmitting(false);
    }
  };

  const cancelPhonePrompt = async () => {
    await api.cancelSign(processKey, signeeKey).catch(() => {});
    setStep("sign");
  };

  const allConsentChecked = checkedConsent.every(Boolean);

  return (
    <div className="portal-shell">
      <header className="portal-header">
        <a href="/" className="brand-link">
          <Logo size={28} />
          <span>Fauxtograph</span>
          <span className="brand-tag">Demo Signing</span>
        </a>
        {info && (
          <span className="muted" style={{ fontSize: 13 }}>
            {info.fileName}
          </span>
        )}
      </header>

      <main className={`portal-main ${step === "document" ? "doc-mode" : ""}`}>
        {step === "loading" && (
          <div className="portal-screen">
            <div className="spinner" style={{ margin: "0 auto" }} />
          </div>
        )}

        {step === "error" && (
          <div className="portal-screen">
            <h1>{(ERROR_COPY[errorCode] ?? ["Something went wrong"])[0]}</h1>
            <p>
              {(ERROR_COPY[errorCode] ?? ["", "Unable to load this signing session."])[1]}
            </p>
          </div>
        )}

        {step === "waiting-turn" && info && (
          <div className="portal-screen">
            <Clock size={48} color="#2e7e58" style={{ marginBottom: 14 }} />
            <h1>Waiting for Previous Signatory</h1>
            <p>
              Sequential signing order is enabled for <strong>{info.fileName}</strong>. You will be
              able to sign as soon as the earlier signatory completes their step.
            </p>
            <button type="button" className="btn btn-primary" onClick={() => void loadData()}>
              Check Again
            </button>
          </div>
        )}

        {step === "greeting" && info && (
          <div className="portal-screen">
            <h1>Hello, {info.name.split(" ")[0]}</h1>
            <p>
              You have received <strong>{info.fileName}</strong> to review and sign electronically
              from <strong>{info.senderName}</strong>.
            </p>
            {info.signeesProgress.length > 1 && (
              <div
                style={{
                  display: "flex",
                  justifyContent: "center",
                  flexWrap: "wrap",
                  gap: 8,
                  margin: "18px 0",
                }}
              >
                {info.signeesProgress.map((sp, i) => (
                  <span
                    key={i}
                    className={`badge ${sp.signed ? "badge-signed" : sp.isCurrent ? "badge-teal" : "badge-draft"}`}
                  >
                    {sp.signed ? "✓ " : ""}
                    {sp.name}
                    {sp.isCurrent ? " (You)" : ""}
                  </span>
                ))}
              </div>
            )}
            <button
              type="button"
              className="btn btn-primary btn-lg"
              style={{ marginTop: 14 }}
              onClick={() => setStep("document")}
            >
              Review Document
            </button>
          </div>
        )}

        {step === "document" && info && (
          <div style={{ width: "100%" }}>
            <div className="portal-doc-band">
              <h1
                style={{
                  textAlign: "center",
                  margin: "0 0 22px",
                  fontSize: 24,
                  letterSpacing: "-0.01em",
                }}
              >
                {info.fileName.replace(/\.pdf$/i, "")}
              </h1>
              <div className="portal-pages">
                {Array.from({ length: info.pageCount }, (_, idx) => (
                  <img
                    key={idx}
                    src={`/s/${processKey}/${signeeKey}/page/${idx + 1}`}
                    alt={`Page ${idx + 1} of ${info.pageCount}`}
                  />
                ))}
              </div>
              <div className="portal-consent">
                {info.consentPrompts.map((prompt, idx) => (
                  <label key={idx}>
                    <input
                      type="checkbox"
                      checked={Boolean(checkedConsent[idx])}
                      onChange={(e) =>
                        setCheckedConsent((prev) =>
                          prev.map((v, i) => (i === idx ? e.target.checked : v))
                        )
                      }
                    />
                    <span>{prompt}</span>
                  </label>
                ))}
              </div>
            </div>
            <div style={{ textAlign: "center", padding: "28px 20px 56px" }}>
              <button
                type="button"
                className="btn btn-primary btn-lg"
                disabled={!allConsentChecked}
                onClick={() => {
                  setFormError("");
                  setStep("sign");
                }}
              >
                Proceed to Sign Document
              </button>
            </div>
          </div>
        )}

        {step === "sign" && info && (
          <div className="portal-screen">
            <h1>Sign Document</h1>
            <p>
              Signing as <strong>{info.name}</strong> ({info.email})
            </p>

            {/* Allow switching simulated signing flow right on the screen */}
            <div
              style={{
                display: "inline-flex",
                gap: 6,
                padding: 4,
                borderRadius: 8,
                background: "#f1f5f9",
                marginBottom: 20,
              }}
            >
              <button
                type="button"
                className={`btn btn-sm ${method === "phone-eid" ? "btn-primary" : "btn-ghost"}`}
                onClick={() => {
                  setMethod("phone-eid");
                  setFormError("");
                }}
              >
                <Smartphone size={14} /> Simulated e-ID
              </button>
              <button
                type="button"
                className={`btn btn-sm ${method === "draw" ? "btn-primary" : "btn-ghost"}`}
                onClick={() => {
                  setMethod("draw");
                  setFormError("");
                }}
              >
                <PenTool size={14} /> Draw / Type
              </button>
              <button
                type="button"
                className={`btn btn-sm ${method === "click" ? "btn-primary" : "btn-ghost"}`}
                onClick={() => {
                  setMethod("click");
                  setFormError("");
                }}
              >
                <Zap size={14} /> Instant Confirm
              </button>
            </div>

            {formError && (
              <div className="alert alert-danger" style={{ marginBottom: 14, textAlign: "left" }}>
                {formError}
              </div>
            )}

            {method === "phone-eid" && (
              <form
                onSubmit={(e) => void submitPhoneSign(e)}
                style={{ maxWidth: 320, margin: "0 auto", display: "grid", gap: 14 }}
              >
                <div className="field-group" style={{ textAlign: "left" }}>
                  <label htmlFor="portal-phone">Mobile Phone Number (simulated)</label>
                  <input
                    id="portal-phone"
                    className="input"
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    style={{ textAlign: "center", fontSize: 20, fontWeight: 600 }}
                  />
                </div>
                <button type="submit" className="btn btn-primary btn-lg" disabled={submitting}>
                  {submitting ? "Sending Request…" : "Send Simulated e-ID Prompt"}
                </button>
              </form>
            )}

            {method === "draw" && (
              <div>
                <div style={{ display: "inline-flex", gap: 8, marginBottom: 10 }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${drawTab === "draw" ? "btn-primary" : ""}`}
                    onClick={() => setDrawTab("draw")}
                  >
                    Draw Signature
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${drawTab === "type" ? "btn-primary" : ""}`}
                    onClick={() => setDrawTab("type")}
                  >
                    Type Signature
                  </button>
                </div>

                {drawTab === "draw" ? (
                  <>
                    <div className="sig-canvas-wrap">
                      <canvas
                        ref={canvasRef}
                        width={460}
                        height={160}
                        className="sig-canvas"
                        onPointerDown={onPointerDown}
                        onPointerMove={onPointerMove}
                        onPointerUp={onPointerUp}
                        onPointerLeave={onPointerUp}
                      />
                    </div>
                    <div style={{ display: "flex", justifyContent: "center", gap: 10 }}>
                      <button type="button" className="btn" onClick={clearCanvas}>
                        <Eraser size={14} /> Clear
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-lg"
                        disabled={submitting}
                        onClick={() => void submitDrawSign()}
                      >
                        {submitting ? "Applying Signature…" : "Apply Drawn Signature"}
                      </button>
                    </div>
                  </>
                ) : (
                  <div style={{ maxWidth: 360, margin: "0 auto", display: "grid", gap: 14 }}>
                    <input
                      className="input"
                      value={typedName}
                      onChange={(e) => setTypedName(e.target.value)}
                      style={{
                        fontFamily: "'Georgia', serif",
                        fontStyle: "italic",
                        fontSize: 24,
                        textAlign: "center",
                        padding: 14,
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-lg"
                      disabled={submitting}
                      onClick={() => void submitDrawSign()}
                    >
                      {submitting ? "Applying Signature…" : "Apply Typed Signature"}
                    </button>
                  </div>
                )}
              </div>
            )}

            {method === "click" && (
              <div style={{ display: "grid", gap: 14, maxWidth: 360, margin: "0 auto" }}>
                <p className="muted" style={{ fontSize: 14 }}>
                  Click below to immediately apply a simulated electronic signature stamp and seal.
                </p>
                <button
                  type="button"
                  className="btn btn-primary btn-lg"
                  disabled={submitting}
                  onClick={() => void submitQuickSign()}
                >
                  {submitting ? "Signing…" : "Confirm & Sign Now"}
                </button>
              </div>
            )}

            <div style={{ marginTop: 18 }}>
              <button type="button" className="btn btn-ghost" onClick={() => setStep("document")}>
                Back to Document
              </button>
            </div>
          </div>
        )}

        {step === "code" && (
          <div className="portal-screen">
            <h1>Signing Prompt Sent</h1>
            <p>
              <strong>Check the verification code:</strong> This simulated mobile e-ID request will
              approve automatically in a few seconds.
            </p>
            <div className="phone-mockup">
              <small style={{ opacity: 0.8 }}>Verification Code</small>
              <div className="phone-code">{controlCode}</div>
              <div className="phone-dots">
                <i />
                <i />
                <i />
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "center", gap: 10, marginTop: 18 }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={submitting}
                onClick={() => void approvePhoneNow()}
              >
                <Check size={15} /> Approve Immediately
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => void cancelPhonePrompt()}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {step === "done" && info && (
          <div className="portal-screen">
            <div className="check-circle">
              <Check size={58} strokeWidth={3} />
            </div>
            <h1>{completed ? "Document Signed & Sealed!" : "Your Signature Is Recorded"}</h1>
            {completed ? (
              <>
                <p>
                  All parties have signed <strong>{info.fileName}</strong>. A sealed copy has been
                  prepared for <strong>{info.email}</strong>.
                </p>
                <div style={{ display: "flex", justifyContent: "center", gap: 10, marginTop: 18 }}>
                  <a
                    className="btn btn-primary btn-lg"
                    href={`/s/${processKey}/${signeeKey}/download`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Download size={16} /> Download Signed PDF
                  </a>
                </div>
                <div
                  className="qr-box"
                  style={{ maxWidth: 380, margin: "22px auto 0", textAlign: "left" }}
                >
                  <img src={qrImageUrl(info.downloadUrl)} alt="QR code to download signed PDF" />
                  <div style={{ minWidth: 0 }}>
                    <strong style={{ fontSize: 13 }}>Download on Another Device</strong>
                    <div
                      className="mono muted"
                      style={{ fontSize: 11, wordBreak: "break-all", marginTop: 4 }}
                    >
                      {info.downloadUrl}
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <>
                <p>
                  Waiting for remaining signatories ({progressCounts.signed}/{progressCounts.total}{" "}
                  completed). The sealed PDF will appear automatically once everyone has signed.
                </p>
                <div className="spinner" style={{ margin: "18px auto 0" }} />
              </>
            )}
          </div>
        )}
      </main>

      <footer className="portal-footer">
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <Shield size={15} color="#2e7e58" />
          Simulated electronic signing powered by Fauxtograph. Demonstration seal only — not legally
          binding.
        </span>
      </footer>
    </div>
  );
}
