import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import { api } from "../api";

// Saving also re-renders the PDF on the server, so allow generous time.
const SAVE_TIMEOUT_MS = 30_000;
const UI_DEFAULTS = "UIMode=notebookbar;TextSidebar=false;TextRuler=false;TextStatusbar=false";
const UI_COLORS =
  "--co-primary-element=#2e7e58;--co-primary-element-light=#eef7f2;--co-primary-text=#ffffff";

type EditorMessage = {
  MessageId?: string;
  Values?: { Status?: string; success?: boolean };
};

export interface DocumentEditorHandle {
  /** Resolves once Collabora Online has saved back through WOPI and updated the server copy. */
  save: () => Promise<void>;
}

interface DocumentEditorProps {
  docId: string;
  onReady: () => void;
}

function parseMessage(data: unknown): EditorMessage | null {
  try {
    return typeof data === "string" ? (JSON.parse(data) as EditorMessage) : null;
  } catch {
    return null;
  }
}

/**
 * Embedded Collabora Online (LibreOffice in the browser) editor loaded via WOPI.
 * Posts the short-lived access token into a hidden form targeting the iframe and
 * coordinates readiness & save completion via WOPI PostMessage.
 */
export const DocumentEditor = forwardRef<DocumentEditorHandle, DocumentEditorProps>(
  ({ docId, onReady }, ref) => {
    const frameName = useId();
    const formRef = useRef<HTMLFormElement>(null);
    const frameRef = useRef<HTMLIFrameElement>(null);
    const pendingSave = useRef<{ isWritten: boolean; finish: (ok: boolean) => void } | null>(null);
    const [session, setSession] = useState<{
      url: string;
      accessToken: string;
      expiresAt: number;
    } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [isReady, setIsReady] = useState(false);

    useEffect(() => {
      let cancelled = false;
      api
        .openEditor(docId)
        .then((s) => {
          if (!cancelled) setSession(s);
        })
        .catch((err) => {
          if (!cancelled) {
            setError(
              err instanceof Error
                ? err.message
                : "Collabora Online is not reachable. Start it with `docker compose up -d office`."
            );
          }
        });
      return () => {
        cancelled = true;
      };
    }, [docId]);

    const origin = session ? new URL(session.url).origin : null;

    const post = (MessageId: string, Values: Record<string, boolean> = {}) => {
      if (!origin) return;
      const payload = JSON.stringify({ MessageId, SendTime: Date.now(), Values });
      frameRef.current?.contentWindow?.postMessage(payload, origin);
    };

    useEffect(() => {
      if (!origin || !session) return undefined;
      const onMessage = (event: MessageEvent) => {
        if (event.origin !== origin || event.source !== frameRef.current?.contentWindow) return;
        const msg = parseMessage(event.data);
        if (msg?.MessageId === "App_LoadingStatus") {
          if (msg.Values?.Status === "Frame_Ready") post("Host_PostmessageReady");
          if (msg.Values?.Status === "Document_Loaded") {
            setIsReady(true);
            onReady();
          }
        }
        const save = pendingSave.current;
        if (save && msg?.MessageId === "Action_Save_Resp") {
          if (msg.Values?.success) save.isWritten = true;
          else save.finish(false);
        }
        if (save?.isWritten && msg?.MessageId === "Doc_LastModifiedTime") {
          save.finish(true);
        }
      };

      window.addEventListener("message", onMessage);
      formRef.current?.submit();
      return () => window.removeEventListener("message", onMessage);
      // Session token uniquely identifies one editor load.
    }, [origin, session?.accessToken]);

    useImperativeHandle(ref, () => ({
      save: () =>
        new Promise<void>((resolve, reject) => {
          const finish = (ok: boolean) => {
            clearTimeout(timer);
            pendingSave.current = null;
            if (ok) resolve();
            else reject(new Error("The document could not be saved from Collabora Online"));
          };
          const timer = setTimeout(() => finish(false), SAVE_TIMEOUT_MS);
          pendingSave.current = { isWritten: false, finish };
          post("Action_Save", {
            DontTerminateEdit: true,
            DontSaveIfUnmodified: false,
            Notify: true,
          });
        }),
    }));

    return (
      <div className="editor-frame-wrap">
        {session && (
          <>
            <form
              ref={formRef}
              method="post"
              target={frameName}
              action={`${session.url}&lang=en&closebutton=0`}
              hidden
            >
              <input type="hidden" name="access_token" value={session.accessToken} readOnly />
              <input type="hidden" name="access_token_ttl" value={session.expiresAt} readOnly />
              <input type="hidden" name="ui_defaults" value={UI_DEFAULTS} readOnly />
              <input type="hidden" name="css_variables" value={UI_COLORS} readOnly />
            </form>
            <iframe
              ref={frameRef}
              name={frameName}
              title="Document Editor"
              allow="clipboard-read *; clipboard-write *"
              style={{ width: "100%", height: "100%", border: 0, display: "block" }}
            />
          </>
        )}
        {!isReady && (
          <div className="editor-loading">
            {error ? (
              <>
                <div className="alert alert-warn" style={{ maxWidth: 520, textAlign: "left" }}>
                  <div>
                    <strong>Collabora Online editor is unavailable</strong>
                    <p style={{ margin: "6px 0 0" }}>{error}</p>
                    <p style={{ margin: "8px 0 0" }}>
                      Run <code className="mono">docker compose up -d office</code> to enable the
                      in-browser LibreOffice editor. Template field editing and PDF signing work
                      without Docker using local LibreOffice.
                    </p>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="spinner" />
                <span className="muted">Opening Collabora Online word processor…</span>
              </>
            )}
          </div>
        )}
      </div>
    );
  }
);
DocumentEditor.displayName = "DocumentEditor";
