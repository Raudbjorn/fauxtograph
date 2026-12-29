<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/logo.png" />
    <img src="assets/logo.png" alt="Fauxtograph" width="136" />
  </picture>
</p>

<h1 align="center">Fauxtograph</h1>

<p align="center">
  <strong>Self-hosted document studio, embedded Collabora/LibreOffice editor, simulated electronic signing workbench, PDF cryptographic sealer, and multi-channel delivery sandbox</strong><br />
  with drop-in <strong>Taktikal</strong> signing API and <strong>Standard Webhooks</strong> compatibility.
</p>

> **Demonstration & Testing Tool Only** — Fauxtograph simulates electronic ID / signature flows locally and seals PDFs with a local self-signed demonstration CA. Signatures produced by Fauxtograph carry **no legal value**.

## Features

- **Generate or Supply Documents**
  - Generate editable documents from built-in OpenDocument (`.fodt`) templates (Mutual NDA, Independent Services Agreement, Employment Offer & Agreement, Blank Custom Document).
  - Or upload your own `.pdf` (sent directly for signing) or editable `.docx`, `.odt`, `.fodt`, `.rtf`, `.txt`, or `.html` file. Any `{{PLACEHOLDER}}` tags in uploaded templates are automatically discovered and turned into live form fields.
- **In-Browser Word Processor (Collabora Online via WOPI)**
  - Full LibreOffice WYSIWYG editing directly inside the workbench via WOPI (`CheckFileInfo`, `GetFile`, `PutFile`) with HMAC-signed short-lived access tokens and optimistic concurrency checks (`X-COOL-WOPI-Timestamp`).
  - Bookmark-preserving template engine keeps sidebar form fields and free-form Collabora edits synchronized without clobbering manual text or formatting.
  - Automatic fallback to local headless LibreOffice (`soffice`) for PDF conversion when Collabora Online is not running.
- **Simulated Electronic Signing Flows**
  - Multi-party signing with optional **sequential signing order** (`signInOrder`).
  - Three simulated signing modes per signatory:
    1. **Simulated Mobile e-ID** (4-digit verification control code, animated phone prompt, configurable auto-approval timer + instant demo approval button)
    2. **Draw / Type Signature** (HTML5 signature pad PNG or typed script stamped onto the PDF)
    3. **One-Click Confirmation**
  - Configurable consent checkboxes, visual stamp placement (`BottomLastPage` / `TopFirstPage`), automatic signature room reservation, and page-by-page document review.
- **Visual Stamping, Audit Trail & Cryptographic PDF Sealing**
  - Stamps visual signature blocks on the target page and appends a full **Signing Certificate & Audit Trail** page (document SHA-256, per-signatory timestamps, signing methods, and IDs).
  - Seals the final PDF with a real detached **ETSI.CAdES.detached (`Adobe.PPKLite`)** CMS cryptographic signature issued by an auto-generated local Fauxtograph Demo CA, with built-in signature verification and tamper detection.
- **Multi-Channel Post-Signing Delivery**
  1. **Built-in Local Mock Inbox (`/inbox`)** — captures signing invitations and completed emails with signed PDF attachments (no external mail container required; also accepts SendGrid `/v3/mail/send` payloads).
  2. **Direct Download Links & QR Codes** — per-signatory tokenized download URLs, Taktikal-style `/:processKey/:signeeKey.pdf` links, and SVG QR codes.
  3. **Signed Standard Webhooks (`/webhooks`)** — HMAC-SHA256 signed `Created (11)`, `SignedDocument (1)`, `AllSigned (2)`, `Canceled (5)`, and `Expired (6)` events with retry semantics, replay UI, and a built-in HMAC-verifying test sink (`/api/webhooks/sink`).
  4. **Local Output Directory Export** — writes completed signed PDFs alongside `.audit.json` metadata sidecars to `EXPORT_DIR` (default `./data/exports`).
  5. **Optional Real SMTP Email** — configure `SMTP_HOST` in `.env` to send real invitation and signed-copy emails with PDF attachments via Nodemailer.
- **Drop-In Taktikal Signing API**
  - Exposes `POST /api/management/signing` (Basic auth, base64 `pdfDocument`, `createSignees`, `flowKey`, `/s/{processKey}/{signeeKey}` URLs) so external applications can point straight at Fauxtograph during local development and demos.

## Prerequisites

- **Node.js** 20+ (`npm`)
- **OpenSSL** (for local demo CA generation and CMS/CAdES PDF sealing & verification)
- **Poppler (`pdftoppm`)** (for rendering PDF pages in the signatory portal)
- **LibreOffice (`soffice`)** and/or **Docker** (for Collabora Online live browser editing)

## Quick Start

```bash
npm install
./run.sh                  # builds if needed, shows the splash banner, starts on http://localhost:4200
./run.sh --office         # same, and starts Collabora Online for in-browser WYSIWYG editing
./run.sh --stop           # stops the Collabora Online container
```

Or run the workspace scripts directly:

```bash
npm run build
npm start
```

Open **http://localhost:4200** in your browser.

### Enable the In-Browser Collabora Online Document Editor (Optional)

```bash
docker compose up -d office
```

Wait ~10 seconds for Collabora Online to listen on `127.0.0.1:9980`. Fauxtograph automatically proxies `/browser/*` and `/cool/*` (HTTP + WebSocket) on its own port (`http://localhost:4200`), so no separate nginx or TLS setup is required. The top bar indicator switches from **Local LibreOffice PDF** to **Collabora Editor Live**.

### Development Mode (Hot Reload)

```bash
npm run dev
```

Runs the TypeScript server on `http://127.0.0.1:4200` and Vite dev server on `http://127.0.0.1:5173`.

## Configuration

Copy `.env.example` to `.env` to override defaults:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4200` | HTTP port |
| `HOST` | `127.0.0.1` | Bind interface |
| `PUBLIC_URL` | `http://localhost:4200` | Base URL embedded in signing/download links and QR codes |
| `DATA_DIR` | `./data` | Local storage for documents, signing processes, inbox, webhooks, and certs |
| `OFFICE_URL` | `http://127.0.0.1:9980` | Collabora Online base URL |
| `WOPI_FILES_BASE_URL` | `http://127.0.0.1:4200/api/wopi/files` | WOPI file URL reachable from Collabora |
| `EDITOR_SECRET` | `fauxtograph-dev-editor-secret` | HMAC secret for WOPI access tokens |
| `SIGNING_CONFIRM_MS` | `4000` | Simulated phone e-ID confirmation delay in ms (`0` for instant) |
| `SIGNING_TIMEZONE` | `UTC` | Timezone printed on signature stamps and evidence page |
| `SIGNING_COMPANY_KEY` | `fauxtograph-company` | Basic auth username for `POST /api/management/signing` |
| `SIGNING_API_KEY` | `fauxtograph-api-key` | Basic auth password for `POST /api/management/signing` |
| `SIGNING_FLOW_KEY` | `fauxtograph-default-flow` | Expected `flowKey` for `POST /api/management/signing` |
| `WEBHOOK_SIGNATURE_KEY` | `fauxtograph-webhook-secret` | Default Standard Webhooks HMAC-SHA256 secret |
| `SIGNING_WEBHOOK_URL` | *(empty)* | Optional default webhook target URL |
| `EXPORT_ENABLED` | `true` | Export completed signed PDFs + `.audit.json` to `EXPORT_DIR` |
| `EXPORT_DIR` | `./data/exports` | Directory for exported signed PDFs |
| `SMTP_HOST` | *(empty)* | Optional SMTP hostname for sending real emails |

## Taktikal-Compatible Signing API Example

```bash
PDF_B64=$(base64 -w0 path/to/document.pdf)
curl -s -X POST http://localhost:4200/api/management/signing \
  -u "fauxtograph-company:fauxtograph-api-key" \
  -H "Content-Type: application/json" \
  -d "{
    \"pdfDocument\": \"${PDF_B64}\",
    \"pdfFileName\": \"contract.pdf\",
    \"flowKey\": \"fauxtograph-default-flow\",
    \"signatureLocation\": \"BottomLastPage\",
    \"createSignees\": [{
      \"name\": \"Alex Rivera\",
      \"email\": \"alex@example.com\",
      \"phoneNumber\": \"5550142\",
      \"signatureType\": \"Electronic\",
      \"communicationDeliveryType\": \"Email\"
    }]
  }"
```

Outgoing webhooks include Standard Webhooks headers (`webhook-id`, `webhook-timestamp`, `webhook-signature: v1,<base64 HMAC-SHA256 of "{id}.{timestamp}.{rawBody}">`).

## Testing & Scripts

```bash
npm test                 # Unit + end-to-end integration tests
npm run typecheck        # TypeScript checks for server and web
npm run build            # Production build for web and server
npm run templates:build  # Rebuild built-in .fodt templates via LibreOffice
npm run logo:build       # Regenerate terminal ANSI logo (assets/logo.ans) from assets/logo.png
```

## License

MIT — see [LICENSE](./LICENSE).
