import fs from "node:fs";
import path from "node:path";
import type { AppConfig } from "./config.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const ANSI_LOGO_PATH = path.join(REPO_ROOT, "assets", "logo.ans");

// Strip ANSI escape codes to measure visible terminal column width accurately.
const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*m|\x1b\]8;;[^\x1b]*\x1b\\/g, "");

const fg = (r: number, g: number, b: number) => `\x1b[38;2;${r};${g};${b}m`;
const GREEN = fg(0x3a, 0xa8, 0x73);
const SLATE = fg(0x8a, 0x99, 0xab);
const BRIGHT = fg(0xe2, 0xe8, 0xf0);
const DIM = fg(0x64, 0x74, 0x8b);
const BOLD = "\x1b[1m";
const RESET = "\x1b[0m";

function canUseColor(): boolean {
  return (
    Boolean(process.stdout.isTTY) &&
    !process.env.NO_COLOR &&
    process.env.TERM !== "dumb"
  );
}

function oscLink(url: string, label: string, fancy: boolean): string {
  return fancy ? `\x1b]8;;${url}\x1b\\${label}\x1b]8;;\x1b\\` : label;
}

/**
 * Renders the compact Fauxtograph startup banner with the quarter-block ANSI logo
 * beside the live server endpoints. Automatically degrades cleanly for piped logs,
 * narrow terminals, or `NO_COLOR`.
 */
export function formatStartupBanner(config: AppConfig, options: { forceColor?: boolean } = {}): string {
  const fancy = options.forceColor ?? canUseColor();
  const cols = process.stdout.columns ?? 100;

  const infoLines: string[] = fancy
    ? [
        `${BOLD}${GREEN}FAUXTOGRAPH${RESET}  ${DIM}v1.0${RESET}`,
        `${SLATE}Document Studio & Simulated Signing Sandbox${RESET}`,
        `${DIM}${"─".repeat(48)}${RESET}`,
        `${SLATE}Workbench   ${RESET} ${BOLD}${BRIGHT}${oscLink(config.publicUrl, config.publicUrl, true)}${RESET}`,
        `${SLATE}Mock Inbox  ${RESET} ${GREEN}${oscLink(`${config.publicUrl}/inbox`, `${config.publicUrl}/inbox`, true)}${RESET}`,
        `${SLATE}Webhooks    ${RESET} ${GREEN}${oscLink(`${config.publicUrl}/webhooks`, `${config.publicUrl}/webhooks`, true)}${RESET}`,
        `${SLATE}Taktikal    ${RESET} ${BRIGHT}POST ${config.publicUrl}/api/management/signing${RESET}`,
        "",
        `${SLATE}Listening   ${RESET} ${DIM}http://${config.host}:${config.port}${RESET}`,
        `${SLATE}Data        ${RESET} ${DIM}${config.dataDir}${RESET}`,
        `${SLATE}Exports     ${RESET} ${DIM}${config.exportDir} (${config.exportEnabled ? "enabled" : "disabled"})${RESET}`,
        `${SLATE}Collabora   ${RESET} ${DIM}${config.officeUrl}${RESET}`,
        "",
        `${DIM}Local demo seals only — signatures carry no legal value.${RESET}`,
      ]
    : [
        "FAUXTOGRAPH — Document Studio & Simulated Signing Sandbox",
        `  Workbench:    ${config.publicUrl}`,
        `  Mock Inbox:   ${config.publicUrl}/inbox`,
        `  Webhooks:     ${config.publicUrl}/webhooks`,
        `  Taktikal API: POST ${config.publicUrl}/api/management/signing`,
        `  Listening:    http://${config.host}:${config.port}`,
        `  Data:         ${config.dataDir}`,
        `  Exports:      ${config.exportDir} (${config.exportEnabled ? "enabled" : "disabled"})`,
        `  Collabora:    ${config.officeUrl}`,
      ];

  if (!fancy || cols < 76 || !fs.existsSync(ANSI_LOGO_PATH)) {
    return `\n${infoLines.join("\n")}\n`;
  }

  const logoLines = fs
    .readFileSync(ANSI_LOGO_PATH, "utf8")
    .replace(/\r?\n$/, "")
    .split(/\r?\n/);

  const logoWidth = Math.max(...logoLines.map((l) => stripAnsi(l).length), 22);
  const totalRows = Math.max(logoLines.length, infoLines.length);
  const infoOffset = Math.max(0, Math.floor((totalRows - infoLines.length) / 2));

  const out: string[] = [""];
  for (let i = 0; i < totalRows; i += 1) {
    const art = logoLines[i] ?? "";
    const pad = " ".repeat(Math.max(0, logoWidth - stripAnsi(art).length));
    const right = infoLines[i - infoOffset] ?? "";
    out.push(`  ${art}${pad}    ${right}`.trimEnd());
  }
  out.push("");
  return `${out.join("\n")}\n`;
}

export function printStartupBanner(config: AppConfig): void {
  process.stdout.write(formatStartupBanner(config));
}
