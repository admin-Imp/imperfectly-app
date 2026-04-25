import { promises as dns } from "node:dns";
import { FROM_ADDRESS } from "./mailer";

// ---------------------------------------------------------------------------
// Live DNS health checks for the sending mail domain (MX / SPF / DKIM / DMARC).
//
// This module is the single source of truth for "is our outbound mail
// deliverability still configured correctly?" — both the admin dashboard
// (`GET /api/admin/email/dns-health`) and the daily alert cron call into
// `buildDnsHealth()` below, so the dashboard and the email always agree on
// what is broken.
// ---------------------------------------------------------------------------

export type DnsCheck = {
  label: string;
  name: string; // DNS name being queried
  type: string; // record type (MX, TXT, CNAME)
  ok: boolean;
  value: string; // human-readable resolved value (or error message)
  detail?: string; // optional extra context
};

export type DnsHealth = {
  domain: string;
  checkedAt: string;
  checks: DnsCheck[];
};

// Pull the bare domain out of the configured FROM address so this stays in
// sync if the sending domain ever changes (e.g. "Imperfectly <x@foo.com>").
export function getMailDomain(): string {
  const m = FROM_ADDRESS.match(/<([^>]+)>/);
  const addr = (m ? m[1] : FROM_ADDRESS).trim();
  const at = addr.lastIndexOf("@");
  return at >= 0 ? addr.slice(at + 1).toLowerCase() : addr.toLowerCase();
}

export async function buildDnsHealth(): Promise<DnsHealth> {
  const domain = getMailDomain();
  const checks: DnsCheck[] = [];

  // --- MX: must include both mx1 + mx2 hostinger hosts ---
  try {
    const mx = await dns.resolveMx(domain);
    const sorted = [...mx].sort((a, b) => a.priority - b.priority);
    const exchanges = sorted.map((r) =>
      r.exchange.toLowerCase().replace(/\.$/, ""),
    );
    const expected = ["mx1.hostinger.com", "mx2.hostinger.com"];
    const missing = expected.filter((e) => !exchanges.includes(e));
    checks.push({
      label: "MX (mail servers)",
      name: domain,
      type: "MX",
      ok: missing.length === 0,
      value: sorted.length
        ? sorted.map((r) => `${r.priority} ${r.exchange}`).join(", ")
        : "(no MX records)",
      detail: missing.length ? `Missing: ${missing.join(", ")}` : undefined,
    });
  } catch (err: any) {
    checks.push({
      label: "MX (mail servers)",
      name: domain,
      type: "MX",
      ok: false,
      value: `Lookup failed: ${err.code || err.message}`,
    });
  }

  // --- SPF: TXT on root domain containing the hostinger include ---
  // ENODATA is a *successful* query that returned no TXT records, so we
  // treat it the same as "no SPF found" rather than as a lookup error.
  try {
    let flat: string[] = [];
    try {
      const txt = await dns.resolveTxt(domain);
      flat = txt.map((parts) => parts.join(""));
    } catch (err: any) {
      if (err.code !== "ENODATA" && err.code !== "ENOTFOUND") throw err;
    }
    const spfRecords = flat.filter((r) => r.toLowerCase().startsWith("v=spf1"));
    const includesHostinger = spfRecords.some((r) =>
      r.toLowerCase().includes("include:_spf.mail.hostinger.com"),
    );
    checks.push({
      label: "SPF (sender policy)",
      name: domain,
      type: "TXT",
      ok: spfRecords.length > 0 && includesHostinger,
      value: spfRecords.length ? spfRecords.join(" | ") : "(no SPF record found)",
      detail:
        spfRecords.length === 0
          ? "No v=spf1 record on the domain"
          : !includesHostinger
            ? "Missing include:_spf.mail.hostinger.com"
            : undefined,
    });
  } catch (err: any) {
    checks.push({
      label: "SPF (sender policy)",
      name: domain,
      type: "TXT",
      ok: false,
      value: `Lookup failed: ${err.code || err.message}`,
    });
  }

  // --- DKIM: three CNAMEs hostingermail-{a,b,c}._domainkey ---
  for (const sel of ["a", "b", "c"]) {
    const host = `hostingermail-${sel}._domainkey.${domain}`;
    try {
      const cname = await dns.resolveCname(host);
      const target = (cname[0] || "").toLowerCase().replace(/\.$/, "");
      // Hostinger publishes targets like
      // hostingermail-a.dkim.mail.hostinger.com — accept any host within the
      // hostinger.com zone, but require an exact suffix match so lookalikes
      // such as "evilhostinger.com" don't sneak through.
      const ok = target === "hostinger.com" || target.endsWith(".hostinger.com");
      checks.push({
        label: `DKIM (hostingermail-${sel})`,
        name: host,
        type: "CNAME",
        ok,
        value: cname.length ? cname.join(", ") : "(no CNAME)",
        detail: ok ? undefined : "CNAME target should be a hostinger.com host",
      });
    } catch (err: any) {
      checks.push({
        label: `DKIM (hostingermail-${sel})`,
        name: host,
        type: "CNAME",
        ok: false,
        value: `Lookup failed: ${err.code || err.message}`,
      });
    }
  }

  // --- DMARC: TXT at _dmarc.<domain> with a p= policy ---
  // ENODATA / ENOTFOUND means the record simply doesn't exist; surface
  // that as "no DMARC record" rather than as a transport-level error.
  const dmarcHost = `_dmarc.${domain}`;
  try {
    let flat: string[] = [];
    try {
      const txt = await dns.resolveTxt(dmarcHost);
      flat = txt.map((parts) => parts.join(""));
    } catch (err: any) {
      if (err.code !== "ENODATA" && err.code !== "ENOTFOUND") throw err;
    }
    const dmarc = flat.find((r) => r.toLowerCase().startsWith("v=dmarc1"));
    const policyMatch = dmarc?.match(/\bp\s*=\s*(none|quarantine|reject)\b/i);
    checks.push({
      label: "DMARC (policy)",
      name: dmarcHost,
      type: "TXT",
      ok: !!dmarc && !!policyMatch,
      value: dmarc || (flat.length ? flat.join(" | ") : "(no DMARC record found)"),
      detail: !dmarc
        ? "No v=DMARC1 record"
        : !policyMatch
          ? "Missing p= policy tag"
          : undefined,
    });
  } catch (err: any) {
    checks.push({
      label: "DMARC (policy)",
      name: dmarcHost,
      type: "TXT",
      ok: false,
      value: `Lookup failed: ${err.code || err.message}`,
    });
  }

  return { domain, checkedAt: new Date().toISOString(), checks };
}
