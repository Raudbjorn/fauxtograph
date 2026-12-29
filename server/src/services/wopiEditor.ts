import crypto from "node:crypto";

const SESSION_MS = 8 * 60 * 60 * 1000;

export interface EditorSession {
  docId: string;
  editorId: string;
  editorName: string;
  /** The page origin the editor iframe is embedded in (for PostMessageOrigin). */
  origin: string;
  expiresAt: number;
}

const signPayload = (payload: string, secret: string): Buffer =>
  crypto.createHmac("sha256", secret).update(payload).digest();

export function createEditorToken(session: EditorSession, secret: string): string {
  const payload = Buffer.from(JSON.stringify(session), "utf8").toString("base64url");
  const sig = signPayload(payload, secret).toString("base64url");
  return `${payload}.${sig}`;
}

/** Returns the session a token represents, or null when forged or expired. */
export function readEditorToken(
  token: string,
  secret: string,
  now = Date.now()
): EditorSession | null {
  if (!token || !token.includes(".")) return null;
  const [payload = "", given = ""] = token.split(".");
  const expected = signPayload(payload, secret);
  const actual = Buffer.from(given, "base64url");
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    return null;
  }
  try {
    const session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as EditorSession;
    return session.expiresAt > now ? session : null;
  } catch {
    return null;
  }
}

/** Queries Collabora Online's WOPI discovery XML for the FODT edit URL. */
export async function discoverEditorUrl(officeUrl: string): Promise<string> {
  const res = await fetch(`${officeUrl.replace(/\/+$/, "")}/hosting/discovery`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`Collabora discovery returned ${res.status}`);
  }
  const xml = await res.text();
  const actions = xml.match(/<action [^>]*>/g) ?? [];
  const action = actions.find((tag) => tag.includes('ext="fodt"') && tag.includes('name="edit"'));
  const url = action?.match(/urlsrc="([^"]+)"/)?.[1];
  if (!url) {
    throw new Error("Collabora discovery XML did not expose an edit action for .fodt");
  }
  return url.replace(/&amp;/g, "&");
}

/**
 * Creates a short-lived WOPI editing session for one document.
 * Rewrites the Collabora iframe origin to `publicOrigin` so the editor is loaded
 * same-origin through Fauxtograph's built-in /browser and /cool reverse proxy.
 */
export async function openEditorSession(params: {
  officeUrl: string;
  wopiFilesBaseUrl: string;
  secret: string;
  docId: string;
  textVersion: string;
  editorId: string;
  editorName: string;
  origin: string;
}): Promise<{ url: string; accessToken: string; expiresAt: number }> {
  const expiresAt = Date.now() + SESSION_MS;
  const accessToken = createEditorToken(
    {
      docId: params.docId,
      editorId: params.editorId,
      editorName: params.editorName,
      origin: params.origin,
      expiresAt,
    },
    params.secret
  );

  const rawEditorUrl = await discoverEditorUrl(params.officeUrl);
  let editorUrl = rawEditorUrl;
  if (params.origin) {
    try {
      const parsed = new URL(rawEditorUrl);
      const targetOrigin = new URL(params.origin);
      parsed.protocol = targetOrigin.protocol;
      parsed.host = targetOrigin.host;
      editorUrl = parsed.toString();
    } catch {
      // Keep raw URL if origin is malformed.
    }
  }

  const wopiSrc = `${params.wopiFilesBaseUrl.replace(/\/+$/, "")}/${encodeURIComponent(params.docId)}/${encodeURIComponent(params.textVersion)}`;
  const separator = editorUrl.includes("?") && !editorUrl.endsWith("?") && !editorUrl.endsWith("&") ? "&" : "";
  return {
    url: `${editorUrl}${separator}WOPISrc=${encodeURIComponent(wopiSrc)}`,
    accessToken,
    expiresAt,
  };
}
