import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface CertPaths {
  caCert: string;
  sealCert: string;
  sealKey: string;
}

const SEVEN_DAYS_SECONDS = 7 * 24 * 60 * 60;

function isCertValid(certPath: string): boolean {
  if (!fs.existsSync(certPath)) return false;
  try {
    execFileSync("openssl", ["x509", "-checkend", String(SEVEN_DAYS_SECONDS), "-noout", "-in", certPath], {
      stdio: "pipe",
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Ensures a local Fauxtograph Demo CA and PDF sealing certificate exist in `certDir`.
 * The CA private key is destroyed immediately after issuing the PDF seal certificate,
 * matching the security practice of generating throwaway local demo credentials.
 */
export function ensureSigningCerts(certDir: string, force = false): CertPaths {
  const pdfDir = path.join(certDir, "pdf");
  const paths: CertPaths = {
    caCert: path.join(certDir, "ca.crt"),
    sealCert: path.join(pdfDir, "pdf-seal.crt"),
    sealKey: path.join(pdfDir, "pdf-seal.key"),
  };

  if (
    !force &&
    fs.existsSync(paths.caCert) &&
    fs.existsSync(paths.sealKey) &&
    isCertValid(paths.sealCert)
  ) {
    return paths;
  }

  fs.mkdirSync(pdfDir, { recursive: true, mode: 0o700 });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fauxtograph-cert-"));
  try {
    const caKey = path.join(tmpDir, "ca.key");
    const csr = path.join(tmpDir, "pdf-seal.csr");
    const extFile = path.join(tmpDir, "pdf-seal.ext");
    const srl = path.join(tmpDir, "ca.srl");

    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:3072",
        "-sha256",
        "-days",
        "365",
        "-nodes",
        "-keyout",
        caKey,
        "-out",
        paths.caCert,
        "-subj",
        "/O=Fauxtograph/CN=Fauxtograph Local Demo CA",
        "-addext",
        "basicConstraints=critical,CA:TRUE,pathlen:0",
        "-addext",
        "keyUsage=critical,keyCertSign,cRLSign",
      ],
      { stdio: "pipe" }
    );

    execFileSync(
      "openssl",
      [
        "req",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        paths.sealKey,
        "-out",
        csr,
        "-subj",
        "/O=Fauxtograph/CN=Fauxtograph Demo Seal",
      ],
      { stdio: "pipe" }
    );

    fs.writeFileSync(
      extFile,
      [
        "basicConstraints=critical,CA:FALSE",
        "keyUsage=critical,digitalSignature,nonRepudiation",
        "extendedKeyUsage=emailProtection",
        "",
      ].join("\n"),
      "utf8"
    );

    execFileSync(
      "openssl",
      [
        "x509",
        "-req",
        "-in",
        csr,
        "-CA",
        paths.caCert,
        "-CAkey",
        caKey,
        "-CAcreateserial",
        "-CAserial",
        srl,
        "-sha256",
        "-days",
        "365",
        "-out",
        paths.sealCert,
        "-extfile",
        extFile,
      ],
      { stdio: "pipe" }
    );

    fs.chmodSync(paths.sealKey, 0o600);
    fs.chmodSync(paths.caCert, 0o644);
    fs.chmodSync(paths.sealCert, 0o644);
  } finally {
    // Destroy CA private key and temporary signing artifacts.
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return paths;
}
