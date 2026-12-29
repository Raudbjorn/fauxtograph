import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Download,
  Edit3,
  Printer,
  RotateCcw,
  Save,
  X,
} from "lucide-react";
import { api } from "../api";
import type {
  DocumentRecord,
  HealthResponse,
  SealVerificationResult,
  SigningProcessView,
} from "../types";
import { DocumentEditor, type DocumentEditorHandle } from "./DocumentEditor";
import { PdfPreview } from "./PdfPreview";
import { SigningSetup, type SigningSubmission } from "./SigningSetup";
import { SigningStatus } from "./SigningStatus";

interface DocumentStudioProps {
  docId?: string;
  processKey?: string;
  health: HealthResponse | null;
  onNavigate: (to: string) => void;
  onChanged: () => void;
}

const REWRITE_DEBOUNCE_MS = 650;

export function DocumentStudio({
  docId,
  processKey,
  health,
  onNavigate,
  onChanged,
}: DocumentStudioProps) {
  const [doc, setDoc] = useState<DocumentRecord | null>(null);
  const [process, setProcess] = useState<SigningProcessView | null>(null);
  const [seal, setSeal] = useState<SealVerificationResult | null>(null);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);

  const [title, setTitle] = useState("");
  const [senderName, setSenderName] = useState("");
  const [blanks, setBlanks] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [stepMode, setStepMode] = useState<"prepare" | "configure">("prepare");
  const [sending, setSending] = useState(false);
  const [restoring, setRestoring] = useState(false);

  // Collabora Online editor overlay state
  const [isEditing, setIsEditing] = useState(false);
  const [editorReady, setEditorReady] = useState(false);
  const [savingEditor, setSavingEditor] = useState(false);
  const editorRef = useRef<DocumentEditorHandle>(null);

  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      if (docId) {
        const res = await api.getDocument(docId);
        setDoc(res.document);
        setProcess(res.signingProcess);
        setSeal(res.seal);
        setTitle(res.document.title);
        setSenderName(res.document.senderName);
        setBlanks(res.document.blanks);
        const blob = await api.fetchDocumentPdf(
          res.document.id,
          `${res.document.generatedAt}-${res.document.status}`
        );
        setPdfBlob(blob);
      } else if (processKey) {
        const res = await api.getProcess(processKey);
        setDoc(null);
        setProcess(res.process);
        setSeal(res.seal);
        const blob = await api.fetchProcessPdf(res.process.key, res.process.status === "Completed");
        setPdfBlob(blob);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load document");
    }
  }, [docId, processKey]);

  useEffect(() => {
    void load();
  }, [load]);

  // Poll automatically while a signing process is active so completed signatures appear live!
  useEffect(() => {
    if (!process || process.status === "Completed" || process.status === "Canceled") return undefined;
    const timer = setInterval(() => {
      void load().then(() => onChanged());
    }, 2500);
    return () => clearInterval(timer);
  }, [process?.key, process?.status, load, onChanged]);

  // Debounced live regeneration when user edits form blanks or title.
  useEffect(() => {
    if (!dirty || !doc || doc.status !== "DRAFT") return undefined;
    const timer = setTimeout(async () => {
      setDirty(false);
      setUpdating(true);
      try {
        const { document: updated } = await api.updateDocument(doc.id, {
          title,
          senderName,
          blanks,
        });
        setDoc(updated);
        const blob = await api.fetchDocumentPdf(updated.id, updated.generatedAt);
        setPdfBlob(blob);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to update document");
      } finally {
        setUpdating(false);
      }
    }, REWRITE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [dirty, doc, title, senderName, blanks]);

  const handleSaveEditor = async () => {
    if (!doc) return;
    setSavingEditor(true);
    setError(null);
    try {
      await editorRef.current?.save();
      setIsEditing(false);
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save edits from Collabora Online");
    } finally {
      setSavingEditor(false);
    }
  };

  const handleRestore = async () => {
    if (!doc) return;
    if (!confirm("Discard free-form word processor edits and restore the original template text?")) {
      return;
    }
    setRestoring(true);
    try {
      await api.restoreDocument(doc.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to restore template text");
    } finally {
      setRestoring(false);
    }
  };

  const handleSendForSigning = async (payload: SigningSubmission) => {
    if (!doc) return;
    setSending(true);
    setError(null);
    try {
      // Flush any unsaved field edits before sending.
      if (dirty) {
        await api.updateDocument(doc.id, { title, senderName, blanks });
        setDirty(false);
      }
      const res = await api.sendForSigning(doc.id, payload);
      setDoc(res.document);
      setProcess(res.signingProcess);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start signing process");
    } finally {
      setSending(false);
    }
  };

  const downloadPdf = () => {
    if (!pdfBlob) return;
    const url = URL.createObjectURL(pdfBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = doc?.fileName ?? process?.pdfFileName ?? "document.pdf";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const printPdf = () => {
    if (!pdfBlob) return;
    const url = URL.createObjectURL(pdfBlob);
    const win = window.open(url, "_blank");
    win?.addEventListener("load", () => win.print());
  };

  const isSigned = process?.status === "Completed" || doc?.status === "SIGNED";
  const isSent = Boolean(process) && !isSigned && process?.status !== "Canceled";
  const activeStep = isSigned ? 3 : isSent ? 2 : stepMode === "configure" ? 1 : 0;

  return (
    <div className="studio-shell">
      <div className="studio-header">
        <div className="studio-title-block">
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onNavigate("/")}>
            <ArrowLeft size={15} /> Back
          </button>
          <h1>{doc?.title ?? process?.pdfFileName ?? "Loading…"}</h1>
          {doc?.editedAt && <span className="badge badge-teal">Edited</span>}
        </div>

        <div className="stepper">
          <span className={`step-pill ${activeStep === 0 ? "active" : activeStep > 0 ? "done" : ""}`}>
            {activeStep > 0 ? <Check size={13} /> : "1."} Prepare &amp; Edit
          </span>
          <span className={`step-pill ${activeStep === 1 ? "active" : activeStep > 1 ? "done" : ""}`}>
            {activeStep > 1 ? <Check size={13} /> : "2."} Configure Signing
          </span>
          <span className={`step-pill ${activeStep >= 2 ? (isSigned ? "done" : "active") : ""}`}>
            {isSigned ? <Check size={13} /> : "3."} {isSigned ? "Signed & Delivered" : "Track & Deliver"}
          </span>
        </div>
      </div>

      {error && (
        <div className="alert alert-danger" style={{ margin: "12px 20px 0" }}>
          {error}
        </div>
      )}

      <div className="studio-grid">
        {/* Left Pane: Form / Signing Setup / Signing Status & Delivery */}
        <div className="studio-left">
          {process && process.status !== "Canceled" ? (
            <SigningStatus
              process={process}
              seal={seal}
              onRefresh={async () => {
                await load();
                onChanged();
              }}
              onNavigate={onNavigate}
            />
          ) : doc && stepMode === "configure" ? (
            <SigningSetup
              defaultSenderName={senderName || doc.senderName}
              health={health}
              sending={sending}
              onBack={() => setStepMode("prepare")}
              onSubmit={(payload) => void handleSendForSigning(payload)}
            />
          ) : doc ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              {doc.lostBlanks.length > 0 && (
                <div className="alert alert-warn">
                  <AlertTriangle size={16} style={{ flexShrink: 0 }} />
                  <div>
                    <strong>Some field placeholders were removed in the word processor:</strong>{" "}
                    <span className="mono">{doc.lostBlanks.join(", ")}</span>. Editing those fields
                    here will not change the document unless you restore original text.
                  </div>
                </div>
              )}

              <div>
                <div className="section-heading">Document Metadata</div>
                <div className="form-grid">
                  <div className="field-group wide">
                    <label>Document Title</label>
                    <input
                      className="input"
                      value={title}
                      onChange={(e) => {
                        setTitle(e.target.value);
                        setDirty(true);
                      }}
                    />
                  </div>
                  <div className="field-group wide">
                    <label>Sender / Organization</label>
                    <input
                      className="input"
                      value={senderName}
                      onChange={(e) => {
                        setSenderName(e.target.value);
                        setDirty(true);
                      }}
                    />
                  </div>
                </div>
              </div>

              {doc.fields.length > 0 ? (
                <div>
                  <div className="section-heading">
                    Live Template Fields ({doc.fields.length})
                  </div>
                  <p className="muted" style={{ margin: "0 0 12px", fontSize: 12.5 }}>
                    Changes update the OpenDocument bookmarks in real time without overwriting any
                    free-form edits you make in Collabora Online.
                  </p>
                  <div className="form-grid">
                    {doc.fields.map((field) => (
                      <div
                        key={field.key}
                        className={`field-group ${field.wide ? "wide" : ""}`}
                      >
                        <label htmlFor={`blank-${field.key}`}>{field.label}</label>
                        <input
                          id={`blank-${field.key}`}
                          className="input"
                          type={field.type === "date" ? "date" : "text"}
                          value={blanks[field.key] ?? ""}
                          onChange={(e) => {
                            setBlanks((prev) => ({ ...prev, [field.key]: e.target.value }));
                            setDirty(true);
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="alert alert-info">
                  <div>
                    {doc.editable ? (
                      <>
                        <strong>Uploaded editable document</strong> — open Collabora Online on the
                        right to edit text, tables, or styling freely before sending for signature.
                      </>
                    ) : (
                      <>
                        <strong>Uploaded PDF document</strong> — ready to preview and send directly
                        for simulated signing and cryptographic sealing.
                      </>
                    )}
                  </div>
                </div>
              )}

              <div style={{ paddingTop: 12, display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn btn-primary btn-lg"
                  disabled={updating || dirty}
                  onClick={() => setStepMode("configure")}
                >
                  Continue to Signing Setup <ArrowRight size={15} />
                </button>
              </div>
            </div>
          ) : (
            <div style={{ display: "grid", placeItems: "center", padding: 48 }}>
              <div className="spinner" />
            </div>
          )}
        </div>

        {/* Right Pane: Toolbar + Live PDF Preview */}
        <div className="studio-right">
          <div className="preview-toolbar">
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <strong style={{ fontSize: 13 }}>
                {isSigned ? "Signed & Sealed PDF" : "Live PDF Preview"}
              </strong>
              {(updating || dirty) && (
                <span className="badge badge-teal">Updating PDF…</span>
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              {doc && doc.status === "DRAFT" && doc.editable && (
                <>
                  {doc.editedAt && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      disabled={restoring || updating}
                      onClick={() => void handleRestore()}
                    >
                      <RotateCcw size={14} /> Restore Original
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={updating}
                    onClick={() => {
                      setEditorReady(false);
                      setIsEditing(true);
                    }}
                  >
                    <Edit3 size={14} /> Edit in Word Processor
                  </button>
                </>
              )}
              <button
                type="button"
                className="btn btn-sm"
                disabled={!pdfBlob}
                onClick={downloadPdf}
              >
                <Download size={14} /> Download
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!pdfBlob}
                onClick={printPdf}
              >
                <Printer size={14} /> Print
              </button>
            </div>
          </div>

          <PdfPreview
            file={pdfBlob}
            isUpdating={updating || dirty || restoring}
            scrollToSignature={isSigned}
          />
        </div>
      </div>

      {/* Full-Screen Collabora Online Word Processor Modal */}
      {doc && isEditing && (
        <div className="editor-overlay">
          <div className="editor-topbar">
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <strong>{doc.title}</strong>
              <span style={{ fontSize: 12, color: "#94a3b8" }}>
                Collabora Online (LibreOffice) • Edits automatically sync back to PDF
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={savingEditor}
                onClick={() => setIsEditing(false)}
              >
                <X size={14} /> Close Without Saving
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={!editorReady || savingEditor}
                onClick={() => void handleSaveEditor()}
              >
                <Save size={14} /> {savingEditor ? "Saving & Rendering PDF…" : "Save & Done"}
              </button>
            </div>
          </div>
          <DocumentEditor
            ref={editorRef}
            docId={doc.id}
            onReady={() => setEditorReady(true)}
          />
        </div>
      )}
    </div>
  );
}
