#!/usr/bin/env node
/**
 * Builds the built-in generic .fodt document templates in server/templates/
 * using LibreOffice (soffice --headless --convert-to fodt) and verifies that
 * every {{PLACEHOLDER}} survives intact inside the Flat OpenDocument XML.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT_DIR = path.join(ROOT, "server", "templates");
fs.mkdirSync(OUT_DIR, { recursive: true });

const CSS = `
  @page { size: A4; margin: 2.2cm 2.2cm 2.2cm 2.2cm; }
  body { font-family: Carlito, "Liberation Sans", Arial, sans-serif; font-size: 10.5pt; line-height: 1.48; color: #1a2233; }
  h1 { font-size: 18pt; color: #0f2942; margin: 0 0 4pt 0; letter-spacing: -0.01em; border-bottom: 1.5pt solid #2e7e58; padding-bottom: 6pt; }
  .subtitle { font-size: 9.5pt; color: #526075; margin: 4pt 0 16pt 0; }
  h2 { font-size: 11.5pt; color: #0f2942; margin: 14pt 0 5pt 0; }
  p { margin: 0 0 8pt 0; }
  table.meta { width: 100%; border-collapse: collapse; margin: 10pt 0 14pt 0; }
  table.meta td { padding: 5pt 8pt; border: 0.6pt solid #cbd5e1; vertical-align: top; }
  table.meta td.label { width: 32%; background-color: #f1f5f9; font-weight: bold; color: #334155; }
  .clause { margin-bottom: 8pt; }
  .sign-note { margin-top: 16pt; font-style: italic; color: #475569; font-size: 9.5pt; }
`;

const page = (title, body) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${title}</title>
<style>${CSS}</style>
</head>
<body>
${body}
</body>
</html>`;

const TEMPLATES = [
  {
    id: "mutual-nda",
    title: "Mutual Non-Disclosure Agreement",
    expectedKeys: [
      "EFFECTIVE_DATE",
      "PARTY_A_NAME",
      "PARTY_A_ADDRESS",
      "PARTY_B_NAME",
      "PARTY_B_ADDRESS",
      "PURPOSE",
      "TERM_YEARS",
      "GOVERNING_LAW",
    ],
    html: page(
      "Mutual Non-Disclosure Agreement",
      `
      <h1>MUTUAL NON-DISCLOSURE AGREEMENT</h1>
      <p class="subtitle">Effective Date: {{EFFECTIVE_DATE}}</p>

      <p>This Mutual Non-Disclosure Agreement ("Agreement") is entered into as of {{EFFECTIVE_DATE}} by and between the following parties:</p>

      <table class="meta">
        <tr><td class="label">Party A</td><td>{{PARTY_A_NAME}}</td></tr>
        <tr><td class="label">Party A Address</td><td>{{PARTY_A_ADDRESS}}</td></tr>
        <tr><td class="label">Party B</td><td>{{PARTY_B_NAME}}</td></tr>
        <tr><td class="label">Party B Address</td><td>{{PARTY_B_ADDRESS}}</td></tr>
        <tr><td class="label">Evaluated Purpose</td><td>{{PURPOSE}}</td></tr>
      </table>

      <h2>1. Definition of Confidential Information</h2>
      <p class="clause">"Confidential Information" means any non-public business, technical, financial, product, customer, or operational information disclosed by either party ("Disclosing Party") to the other party ("Receiving Party"), whether orally, visually, or in written or electronic form, in connection with {{PURPOSE}}.</p>

      <h2>2. Obligations of Confidentiality</h2>
      <p class="clause">Each Receiving Party agrees to: (a) hold the Disclosing Party's Confidential Information in strict confidence using at least the same degree of care it uses to protect its own confidential information, and never less than reasonable care; (b) use Confidential Information solely for {{PURPOSE}}; and (c) restrict access to employees, officers, and advisors who have a legitimate need to know and are bound by comparable confidentiality obligations.</p>

      <h2>3. Exclusions</h2>
      <p class="clause">Confidential Information does not include information that: (a) is or becomes generally available to the public without breach of this Agreement; (b) was lawfully known to the Receiving Party prior to disclosure; (c) is independently developed without use of or reference to Confidential Information; or (d) is lawfully obtained from a third party without confidentiality restrictions.</p>

      <h2>4. Term and Survival</h2>
      <p class="clause">This Agreement remains in effect for {{TERM_YEARS}} year(s) from the Effective Date unless earlier terminated in writing by either party. Confidentiality obligations with respect to Confidential Information disclosed during the term shall survive termination for {{TERM_YEARS}} year(s).</p>

      <h2>5. Return or Destruction</h2>
      <p class="clause">Upon written request from the Disclosing Party, the Receiving Party shall promptly return or destroy all copies of Confidential Information in its possession, except for routine archival backups maintained in the ordinary course of business.</p>

      <h2>6. Governing Law</h2>
      <p class="clause">This Agreement shall be governed by and construed in accordance with the laws of {{GOVERNING_LAW}}, without regard to conflict-of-law principles.</p>

      <p class="sign-note">IN WITNESS WHEREOF, the parties have executed this Mutual Non-Disclosure Agreement electronically as indicated below.</p>
      `
    ),
  },
  {
    id: "services-agreement",
    title: "Independent Services Agreement",
    expectedKeys: [
      "EFFECTIVE_DATE",
      "CLIENT_NAME",
      "CLIENT_ADDRESS",
      "PROVIDER_NAME",
      "PROVIDER_ADDRESS",
      "SCOPE_OF_WORK",
      "START_DATE",
      "END_DATE",
      "FEE_AMOUNT",
      "PAYMENT_TERMS",
      "GOVERNING_LAW",
    ],
    html: page(
      "Independent Services Agreement",
      `
      <h1>INDEPENDENT SERVICES AGREEMENT</h1>
      <p class="subtitle">Effective Date: {{EFFECTIVE_DATE}}</p>

      <p>This Independent Services Agreement ("Agreement") is made as of {{EFFECTIVE_DATE}} between:</p>

      <table class="meta">
        <tr><td class="label">Client</td><td>{{CLIENT_NAME}}</td></tr>
        <tr><td class="label">Client Address</td><td>{{CLIENT_ADDRESS}}</td></tr>
        <tr><td class="label">Service Provider</td><td>{{PROVIDER_NAME}}</td></tr>
        <tr><td class="label">Provider Address</td><td>{{PROVIDER_ADDRESS}}</td></tr>
        <tr><td class="label">Engagement Period</td><td>{{START_DATE}} to {{END_DATE}}</td></tr>
        <tr><td class="label">Compensation</td><td>{{FEE_AMOUNT}} ({{PAYMENT_TERMS}})</td></tr>
      </table>

      <h2>1. Scope of Services</h2>
      <p class="clause">{{PROVIDER_NAME}} agrees to perform the following professional services for {{CLIENT_NAME}}: {{SCOPE_OF_WORK}}. Services shall be delivered in a timely, professional manner consistent with industry standards.</p>

      <h2>2. Term and Schedule</h2>
      <p class="clause">Work under this Agreement commences on {{START_DATE}} and continues through {{END_DATE}}, unless extended in writing or terminated earlier by either party with fourteen (14) days' written notice.</p>

      <h2>3. Fees and Payment</h2>
      <p class="clause">In consideration for the Services, {{CLIENT_NAME}} shall pay {{PROVIDER_NAME}} {{FEE_AMOUNT}}, payable according to the following terms: {{PAYMENT_TERMS}}. Any pre-approved, documented out-of-pocket expenses shall be invoiced separately.</p>

      <h2>4. Independent Contractor Status</h2>
      <p class="clause">{{PROVIDER_NAME}} performs all Services as an independent contractor and not as an employee, partner, or agent of {{CLIENT_NAME}}. Nothing in this Agreement creates an employment relationship or authority to bind the other party.</p>

      <h2>5. Intellectual Property and Confidentiality</h2>
      <p class="clause">Upon full payment of applicable fees, deliverables created specifically for {{CLIENT_NAME}} under this Agreement shall belong to {{CLIENT_NAME}}, excluding pre-existing tools or general know-how owned by {{PROVIDER_NAME}}. Both parties agree to keep non-public business and technical information confidential.</p>

      <h2>6. Governing Law</h2>
      <p class="clause">This Agreement is governed by the laws of {{GOVERNING_LAW}}.</p>

      <p class="sign-note">By signing electronically below, both parties confirm acceptance of the terms stated in this Services Agreement.</p>
      `
    ),
  },
  {
    id: "employment-agreement",
    title: "Employment Offer & Agreement",
    expectedKeys: [
      "EMPLOYER_NAME",
      "EMPLOYER_ADDRESS",
      "EMPLOYEE_NAME",
      "EMPLOYEE_EMAIL",
      "JOB_TITLE",
      "DEPARTMENT",
      "START_DATE",
      "COMPENSATION",
      "WORK_LOCATION",
      "MANAGER_NAME",
    ],
    html: page(
      "Employment Offer & Agreement",
      `
      <h1>EMPLOYMENT OFFER &amp; AGREEMENT</h1>
      <p class="subtitle">Prepared by {{EMPLOYER_NAME}}</p>

      <p>We are pleased to offer {{EMPLOYEE_NAME}} employment with {{EMPLOYER_NAME}} under the terms outlined below.</p>

      <table class="meta">
        <tr><td class="label">Employer</td><td>{{EMPLOYER_NAME}}</td></tr>
        <tr><td class="label">Employer Address</td><td>{{EMPLOYER_ADDRESS}}</td></tr>
        <tr><td class="label">Employee</td><td>{{EMPLOYEE_NAME}}</td></tr>
        <tr><td class="label">Employee Email</td><td>{{EMPLOYEE_EMAIL}}</td></tr>
        <tr><td class="label">Role &amp; Department</td><td>{{JOB_TITLE}} — {{DEPARTMENT}}</td></tr>
        <tr><td class="label">Reporting Manager</td><td>{{MANAGER_NAME}}</td></tr>
        <tr><td class="label">Start Date</td><td>{{START_DATE}}</td></tr>
        <tr><td class="label">Work Location</td><td>{{WORK_LOCATION}}</td></tr>
        <tr><td class="label">Base Compensation</td><td>{{COMPENSATION}}</td></tr>
      </table>

      <h2>1. Position and Responsibilities</h2>
      <p class="clause">Your position will be {{JOB_TITLE}} within the {{DEPARTMENT}} team, reporting to {{MANAGER_NAME}}. Your primary work location will be {{WORK_LOCATION}}, subject to applicable workplace policies.</p>

      <h2>2. Compensation and Benefits</h2>
      <p class="clause">Your starting compensation will be {{COMPENSATION}}, paid according to {{EMPLOYER_NAME}}'s standard payroll schedule and subject to applicable statutory withholdings. You will be eligible to participate in standard company benefit programs in accordance with plan terms.</p>

      <h2>3. Confidentiality and Policies</h2>
      <p class="clause">During and after employment, you agree to safeguard confidential company and customer information and to abide by published workplace safety, security, and conduct policies.</p>

      <h2>4. Commencement</h2>
      <p class="clause">Your anticipated start date is {{START_DATE}}. Please review this agreement carefully and confirm your acceptance by signing electronically below.</p>

      <p class="sign-note">Accepted and agreed by the parties via electronic signature below.</p>
      `
    ),
  },
  {
    id: "blank",
    title: "Blank Custom Document",
    expectedKeys: ["DOCUMENT_TITLE", "DATE", "AUTHOR", "SUMMARY"],
    html: page(
      "Custom Document",
      `
      <h1>{{DOCUMENT_TITLE}}</h1>
      <p class="subtitle">Date: {{DATE}} &nbsp;|&nbsp; Prepared by: {{AUTHOR}}</p>

      <p>{{SUMMARY}}</p>

      <p>Use the embedded document editor to customize headings, paragraphs, tables, and formatting before sending this document for signature.</p>
      `
    ),
  },
];

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fauxtograph-tpl-"));
try {
  for (const tpl of TEMPLATES) {
    const htmlPath = path.join(tmpDir, `${tpl.id}.html`);
    const outPath = path.join(OUT_DIR, `${tpl.id}.fodt`);
    fs.writeFileSync(htmlPath, tpl.html, "utf8");
    execFileSync(
      "soffice",
      [
        `-env:UserInstallation=file://${tmpDir}/lo-${tpl.id}`,
        "--headless",
        "--convert-to",
        "fodt:OpenDocument Text Flat XML",
        "--outdir",
        tmpDir,
        htmlPath,
      ],
      { stdio: "pipe" }
    );
    const fodt = fs.readFileSync(path.join(tmpDir, `${tpl.id}.fodt`), "utf8");
    const found = [...new Set([...fodt.matchAll(/\{\{([A-Z0-9_]+)\}\}/g)].map((m) => m[1]))].sort();
    const expected = [...tpl.expectedKeys].sort();
    if (JSON.stringify(found) !== JSON.stringify(expected)) {
      throw new Error(
        `Template ${tpl.id} placeholder mismatch!\nExpected: ${expected.join(", ")}\nFound:    ${found.join(", ")}`
      );
    }
    fs.writeFileSync(outPath, fodt, "utf8");
    console.log(`Built ${tpl.id}.fodt (${found.length} placeholders: ${found.join(", ")})`);
  }
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
