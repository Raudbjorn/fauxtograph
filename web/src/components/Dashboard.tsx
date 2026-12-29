import { useEffect, useRef, useState } from "react";
import {
  FileCheck2,
  FilePlus2,
  FileText,
  Trash2,
  Upload,
  ExternalLink,
  KeyRound,
} from "lucide-react";
import { api } from "../api";
import type { DocumentRecord, SigningProcessView, TemplateDefinition } from "../types";

interface DashboardProps {
  onNavigate: (to: string) => void;
  onChanged: () => void;
}

function statusBadge(status: string) {
  switch (status) {
    case "SIGNED":
    case "Completed":
      return <span className="badge badge-signed">Signed</span>;
    case "SENT":
    case "Created":
      return <span className="badge badge-sent">Pending Signatures</span>;
    case "PARTIALLY_SIGNED":
    case "PartiallySigned":
      return <span className="badge badge-partial">Partially Signed</span>;
    case "CANCELED":
    case "Canceled":
      return <span className="badge badge-danger">Canceled</span>;
    case "EXPIRED":
    case "Expired":
      return <span className="badge badge-warn">Expired</span>;
    default:
      return <span className="badge badge-draft">Draft</span>;
  }
}

function sourceLabel(source: DocumentRecord["source"]) {
  switch (source) {
    case "template":
      return "Template";
    case "upload-editable":
      return "Uploaded (Editable)";
    case "upload-pdf":
      return "Uploaded PDF";
    default:
      return "API";
  }
}

export function Dashboard({ onNavigate, onChanged }: DashboardProps) {
  const [templates, setTemplates] = useState<TemplateDefinition[]>([]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [externalProcesses, setExternalProcesses] = useState<SigningProcessView[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    try {
      const [tplRes, docRes, procRes] = await Promise.all([
        api.listTemplates(),
        api.listDocuments(),
        api.listProcesses(),
      ]);
      setTemplates(tplRes.templates);
      setDocuments(docRes.documents);
      // Processes created externally via POST /api/management/signing have no linked documentId.
      setExternalProcesses(procRes.processes.filter((p) => !p.documentId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load workspace");
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const createFromTemplate = async (tpl: TemplateDefinition) => {
    setBusy(`Generating ${tpl.name}…`);
    setError(null);
    try {
      const { document } = await api.createFromTemplate({ templateId: tpl.id });
      onChanged();
      onNavigate(`/documents/${document.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate document");
    } finally {
      setBusy(null);
    }
  };

  const handleUpload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(`Importing ${file.name}…`);
    setError(null);
    try {
      const { document } = await api.uploadDocument(file);
      onChanged();
      onNavigate(`/documents/${document.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload document");
    } finally {
      setBusy(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const deleteDoc = async (doc: DocumentRecord) => {
    if (!confirm(`Delete "${doc.title}"?`)) return;
    await api.deleteDocument(doc.id);
    onChanged();
    void load();
  };

  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>Document Signing Workbench</h1>
          <p>
            Generate from a template or upload your own file, edit in Collabora Online, simulate
            electronic signing, seal the PDF, and deliver to signatories.
          </p>
        </div>
      </div>

      {error && (
        <div className="alert alert-danger" style={{ marginBottom: 18 }}>
          {error}
        </div>
      )}
      {busy && (
        <div className="alert alert-info" style={{ marginBottom: 18, alignItems: "center" }}>
          <div className="spinner" style={{ width: 18, height: 18, borderWidth: 2 }} />
          <span>{busy}</span>
        </div>
      )}

      <div className="create-grid">
        <section className="card">
          <div className="card-header">
            <strong style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <FilePlus2 size={16} color="#2e7e58" />
              Generate from Template
            </strong>
            <span className="muted" style={{ fontSize: 12 }}>
              Live bookmarks + Collabora editing
            </span>
          </div>
          <div className="card-body">
            <div className="template-grid">
              {templates.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  className="template-card"
                  disabled={Boolean(busy)}
                  onClick={() => createFromTemplate(tpl)}
                >
                  <h3>{tpl.name}</h3>
                  <p>{tpl.description}</p>
                  <span className="badge badge-teal" style={{ marginTop: 4 }}>
                    {tpl.fields.length} editable fields
                  </span>
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <strong style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <Upload size={16} color="#2e7e58" />
              Provide Your Own Document
            </strong>
            <span className="muted" style={{ fontSize: 12 }}>
              PDF, DOCX, ODT, FODT
            </span>
          </div>
          <div className="card-body">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.odt,.fodt,.rtf,.txt,.html,.htm"
              hidden
              onChange={(e) => void handleUpload(e.target.files?.[0])}
            />
            <div
              className={`dropzone ${dragging ? "dragging" : ""}`}
              onClick={() => !busy && fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                void handleUpload(e.dataTransfer.files?.[0]);
              }}
            >
              <Upload size={28} color="#2e7e58" />
              <div>
                <strong>Drop a document here or click to browse</strong>
                <p className="muted" style={{ margin: "6px 0 0", fontSize: 12.5 }}>
                  Upload a <code>.pdf</code> to send directly for signing, or upload{" "}
                  <code>.docx</code> / <code>.odt</code> / <code>.fodt</code> to edit in the word
                  processor. Any <code>{"{{PLACEHOLDER}}"}</code> tags become live form fields.
                </p>
              </div>
            </div>
          </div>
        </section>
      </div>

      <section className="card" style={{ marginBottom: 24 }}>
        <div className="card-header">
          <strong style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <FileText size={16} color="#2e7e58" />
            Documents ({documents.length})
          </strong>
        </div>
        {documents.length === 0 ? (
          <div className="card-body" style={{ textAlign: "center", padding: "40px 20px" }}>
            <p className="muted" style={{ margin: 0 }}>
              No documents yet. Pick a template above or upload a PDF/DOCX/FODT file to get started.
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Document</th>
                  <th>Source</th>
                  <th>Status</th>
                  <th>Pages</th>
                  <th>Updated</th>
                  <th style={{ textAlign: "right" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {documents.map((doc) => (
                  <tr key={doc.id}>
                    <td>
                      <a
                        href={`/documents/${doc.id}`}
                        onClick={(e) => {
                          e.preventDefault();
                          onNavigate(`/documents/${doc.id}`);
                        }}
                        style={{ fontWeight: 600, textDecoration: "none", color: "var(--ink)" }}
                      >
                        {doc.title}
                      </a>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {doc.fileName}
                        {doc.editedAt ? " • edited in word processor" : ""}
                      </div>
                    </td>
                    <td>
                      <span className="badge badge-draft">{sourceLabel(doc.source)}</span>
                    </td>
                    <td>
                      {statusBadge(doc.status)}
                      {doc.signingSummary && (
                        <span className="muted" style={{ marginLeft: 8, fontSize: 12 }}>
                          {doc.signingSummary.signedCount}/{doc.signingSummary.totalSignees} signed
                        </span>
                      )}
                    </td>
                    <td>{doc.pageCount}</td>
                    <td className="muted" style={{ fontSize: 12.5 }}>
                      {new Date(doc.updatedAt).toLocaleString()}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <div style={{ display: "inline-flex", gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => onNavigate(`/documents/${doc.id}`)}
                        >
                          {doc.status === "SIGNED" ? (
                            <>
                              <FileCheck2 size={14} /> View Signed
                            </>
                          ) : (
                            "Open"
                          )}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          title="Delete document"
                          onClick={() => void deleteDoc(doc)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {externalProcesses.length > 0 && (
        <section className="card">
          <div className="card-header">
            <strong style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <KeyRound size={16} color="#2e7e58" />
              External Signing API Processes ({externalProcesses.length})
            </strong>
            <span className="muted" style={{ fontSize: 12 }}>
              Created via POST /api/management/signing
            </span>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Document</th>
                  <th>Process Key</th>
                  <th>Signatories</th>
                  <th>Status</th>
                  <th style={{ textAlign: "right" }}>Inspect</th>
                </tr>
              </thead>
              <tbody>
                {externalProcesses.map((proc) => (
                  <tr key={proc.key}>
                    <td>
                      <strong>{proc.pdfFileName}</strong>
                      <div className="muted" style={{ fontSize: 12 }}>
                        Sender: {proc.senderName}
                      </div>
                    </td>
                    <td className="mono" style={{ fontSize: 12 }}>
                      {proc.key.slice(0, 14)}…
                    </td>
                    <td>
                      {proc.signees.filter((s) => s.signed).length}/{proc.signees.length} signed
                    </td>
                    <td>{statusBadge(proc.status)}</td>
                    <td style={{ textAlign: "right" }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => onNavigate(`/signing/${proc.key}`)}
                      >
                        <ExternalLink size={14} /> Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
