/**
 * PortalStore.jsx — Portal Tools store page
 *
 * Drop this file into your portal's React app (e.g. pages/store.jsx or
 * app/store/page.jsx).
 *
 * Props:
 *   apiFetch(path, options) — portal helper that proxies requests through a
 *     server route injecting X-Bridge-Secret automatically (see README Step 6).
 *   usePortalSession() — hook returning { user: { email, role, patients? } }
 *     where role is "patient" | "expert" and patients is an array of
 *     { email, name } for the expert's patient list (only needed for experts).
 *
 * Expert on-behalf-of-patient flow:
 *   When an expert clicks "Purchase", a confirmation dialog appears with a
 *   patient selector dropdown. The expert can choose a patient or leave it
 *   as "Purchase for myself". The selected patient's email is sent as
 *   `forPatientEmail` in the purchase payload. Patients never see this selector.
 *
 * Delivery flow:
 *   Purchases are loaded from GET /api/bridge/my-purchases on mount.
 *   A tool the user has already bought shows a "Download / Open" button
 *   (or "Access" when no contentUrl is set) instead of the purchase button.
 *   After a successful purchase the purchased set is updated immediately so
 *   the button switches without requiring a page refresh.
 */

import { useState, useEffect, useCallback } from "react";

const INSUFFICIENT_BALANCE_MSG =
  "Insufficient wallet balance — please top up in the Imperfectly app";

function formatPrice(paise) {
  return `₹${(paise / 100).toFixed(2)}`;
}

function audienceBadge(audience) {
  const map = { patients: "Patients", experts: "Experts", both: "All" };
  return map[audience] || audience;
}

export default function PortalStore({ apiFetch, usePortalSession }) {
  const { user } = usePortalSession();
  const isExpert = user?.role === "expert";

  const [tools, setTools]           = useState([]);
  const [balance, setBalance]       = useState(null);
  const [loading, setLoading]       = useState(true);
  const [error, setError]           = useState(null);
  const [purchasing, setPurchasing] = useState(null); // toolId being purchased
  // confirm: { tool, forPatientEmail } — null when no dialog open
  const [confirm, setConfirm]       = useState(null);
  const [toast, setToast]           = useState(null);
  // Map of toolId → purchase record (includes contentUrl) for owned tools
  const [purchasedMap, setPurchasedMap] = useState({});
  // "my-purchases" tab visibility
  const [showPurchases, setShowPurchases] = useState(false);

  const showToast = (msg, type = "success") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 4000);
  };

  const loadStore = useCallback(async () => {
    if (!user?.email) return;
    setLoading(true);
    setError(null);
    try {
      const [toolsRes, balRes, purchasesRes] = await Promise.all([
        apiFetch("/api/bridge/portal-tools", {
          headers: { "X-User-Email": user.email },
        }),
        apiFetch("/api/bridge/wallet-balance", {
          headers: { "X-User-Email": user.email },
        }),
        apiFetch("/api/bridge/my-purchases", {
          headers: { "X-User-Email": user.email },
        }),
      ]);
      if (!toolsRes.ok || !balRes.ok) throw new Error("Failed to load store");
      const [toolsData, balData] = await Promise.all([
        toolsRes.json(),
        balRes.json(),
      ]);
      setTools(toolsData);
      setBalance(balData.balance);

      // Build toolId → purchase map (most-recent purchase per tool)
      if (purchasesRes.ok) {
        const purchasesData = await purchasesRes.json();
        const map = {};
        for (const p of purchasesData) {
          if (!map[p.toolId]) map[p.toolId] = p;
        }
        setPurchasedMap(map);
      }
    } catch (e) {
      setError(e.message || "Could not load the store. Please try again.");
    } finally {
      setLoading(false);
    }
  }, [user?.email, apiFetch]);

  useEffect(() => { loadStore(); }, [loadStore]);

  // Generate a stable UUID for this attempt. Generated once when the dialog
  // opens and reused on retries so the same action never double-charges even
  // if the user submits multiple times before the first response arrives.
  function newUuid() {
    if (typeof crypto !== "undefined" && crypto.randomUUID) {
      return crypto.randomUUID();
    }
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  const openConfirm = (tool) => {
    setConfirm({ tool, forPatientEmail: "", idempotencyKey: newUuid() });
  };

  const handlePurchaseConfirm = async () => {
    if (!confirm) return;
    const { tool, forPatientEmail, idempotencyKey } = confirm;
    setConfirm(null);
    setPurchasing(tool.id);
    const body = {
      userEmail: user.email,
      toolId: tool.id,
      idempotencyKey,
    };
    if (isExpert && forPatientEmail && forPatientEmail.trim()) {
      body.forPatientEmail = forPatientEmail.trim().toLowerCase();
    }

    try {
      const res = await apiFetch("/api/bridge/portal-tools/purchase", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-User-Email": user.email,
        },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(
          res.status === 402
            ? INSUFFICIENT_BALANCE_MSG
            : data.error || "Purchase failed",
          "error"
        );
        return;
      }
      setBalance(data.newBalance);
      const forLabel =
        isExpert && body.forPatientEmail
          ? ` for ${body.forPatientEmail}`
          : "";
      showToast(`"${tool.name}" purchased successfully${forLabel}!`);

      // Mark the tool as purchased in the local map so the Download button
      // appears immediately without waiting for a full reload.
      setPurchasedMap((prev) => ({
        ...prev,
        [tool.id]: {
          toolId: tool.id,
          toolName: tool.name,
          contentUrl: tool.contentUrl || null,
          amountCharged: tool.price,
          purchaseId: data.purchaseId,
        },
      }));
    } catch {
      showToast("Network error — please try again.", "error");
    } finally {
      setPurchasing(null);
    }
  };

  if (loading) {
    return (
      <div style={styles.center}>
        <div style={styles.spinner} />
        <p style={{ color: "#888", marginTop: 12 }}>Loading store…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div style={styles.center}>
        <p style={{ color: "#c0392b" }}>{error}</p>
        <button style={styles.retryBtn} onClick={loadStore}>Retry</button>
      </div>
    );
  }

  const patientList = (isExpert && Array.isArray(user?.patients))
    ? user.patients
    : [];

  const purchasedList = Object.values(purchasedMap);

  return (
    <div style={styles.page}>
      {/* Toast */}
      {toast && (
        <div
          style={{
            ...styles.toast,
            background: toast.type === "error" ? "#c0392b" : "#27ae60",
          }}
        >
          {toast.msg}
        </div>
      )}

      {/* Confirmation dialog */}
      {confirm && (
        <div style={styles.overlay}>
          <div style={styles.dialog}>
            <h3 style={{ margin: "0 0 8px" }}>Confirm Purchase</h3>
            <p style={{ margin: "0 0 4px" }}>
              <strong>{confirm.tool.name}</strong>
            </p>
            <p style={{ margin: "0 0 12px", color: "#555", fontSize: 14 }}>
              {confirm.tool.description}
            </p>
            <p style={{ margin: "0 0 4px" }}>
              Price: <strong>{formatPrice(confirm.tool.price)}</strong>
            </p>
            <p style={{ margin: "0 0 16px", color: "#555", fontSize: 13 }}>
              Your balance after:{" "}
              <strong>{formatPrice(balance - confirm.tool.price)}</strong>
            </p>

            {/* Expert-only: patient selector */}
            {isExpert && (
              <div style={{ marginBottom: 16 }}>
                <label style={styles.label}>Purchase on behalf of</label>
                {patientList.length > 0 ? (
                  <select
                    style={styles.select}
                    value={confirm.forPatientEmail}
                    onChange={(e) =>
                      setConfirm((c) => ({ ...c, forPatientEmail: e.target.value }))
                    }
                  >
                    <option value="">— Myself —</option>
                    {patientList.map((p) => (
                      <option key={p.email} value={p.email}>
                        {p.name ? `${p.name} (${p.email})` : p.email}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="email"
                    placeholder="Patient email (leave blank for self)"
                    style={styles.input}
                    value={confirm.forPatientEmail}
                    onChange={(e) =>
                      setConfirm((c) => ({ ...c, forPatientEmail: e.target.value }))
                    }
                  />
                )}
                {confirm.forPatientEmail && (
                  <p style={{ fontSize: 12, color: "#555", margin: "4px 0 0" }}>
                    Cost deducted from your wallet; tool assigned to the patient.
                  </p>
                )}
              </div>
            )}

            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button
                style={styles.cancelBtn}
                onClick={() => setConfirm(null)}
              >
                Cancel
              </button>
              <button style={styles.buyBtn} onClick={handlePurchaseConfirm}>
                Confirm Purchase
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Header */}
      <div style={styles.header}>
        <h1 style={styles.title}>Store</h1>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          {purchasedList.length > 0 && (
            <button
              style={{
                ...styles.tabBtn,
                background: showPurchases ? "#FF6B22" : "#f4f4f4",
                color: showPurchases ? "#fff" : "#333",
              }}
              onClick={() => setShowPurchases((v) => !v)}
            >
              My Purchases ({purchasedList.length})
            </button>
          )}
          <div style={styles.balanceChip}>
            Wallet:{" "}
            <strong>{balance !== null ? formatPrice(balance) : "—"}</strong>
          </div>
        </div>
      </div>

      {/* My Purchases tab */}
      {showPurchases ? (
        <div>
          <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 16 }}>My Purchases</h2>
          {purchasedList.length === 0 ? (
            <p style={{ color: "#888" }}>No purchases yet.</p>
          ) : (
            <div style={styles.grid}>
              {purchasedList.map((p) => (
                <div key={p.toolId} style={{ ...styles.card, borderColor: "#d4f0e0" }}>
                  <span style={styles.ownedBadge}>Purchased</span>
                  <h2 style={styles.toolName}>{p.toolName}</h2>
                  {p.toolDescription && (
                    <p style={styles.toolDesc}>{p.toolDescription}</p>
                  )}
                  <p style={{ fontSize: 12, color: "#888", margin: "4px 0 0" }}>
                    Paid: {formatPrice(p.amountCharged)}
                  </p>
                  {p.contentUrl ? (
                    <a
                      href={p.contentUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={styles.accessBtn}
                    >
                      Download / Open ↗
                    </a>
                  ) : (
                    <span style={styles.pendingNote}>
                      Content coming soon — check back later.
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
          <button
            style={{ ...styles.retryBtn, marginTop: 24 }}
            onClick={() => setShowPurchases(false)}
          >
            ← Back to Store
          </button>
        </div>
      ) : (
        /* Store listing */
        <>
          {tools.length === 0 ? (
            <p style={{ color: "#888", textAlign: "center", marginTop: 40 }}>
              No tools available right now.
            </p>
          ) : (
            <div style={styles.grid}>
              {tools.map((tool) => {
                const owned    = Boolean(purchasedMap[tool.id]);
                const canAfford = balance !== null && balance >= tool.price;
                const isBuying  = purchasing === tool.id;
                const purchase  = purchasedMap[tool.id];
                return (
                  <div
                    key={tool.id}
                    style={{
                      ...styles.card,
                      borderColor: owned ? "#d4f0e0" : "#eee",
                    }}
                  >
                    <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                      {tool.category && (
                        <span style={styles.categoryBadge}>{tool.category}</span>
                      )}
                      <span style={styles.audienceBadge}>
                        {audienceBadge(tool.audience)}
                      </span>
                      {owned && (
                        <span style={styles.ownedBadge}>Purchased</span>
                      )}
                    </div>
                    <h2 style={styles.toolName}>{tool.name}</h2>
                    <p style={styles.toolDesc}>{tool.description}</p>
                    <div style={styles.cardFooter}>
                      <span style={styles.price}>{formatPrice(tool.price)}</span>
                      {owned ? (
                        purchase?.contentUrl ? (
                          <a
                            href={purchase.contentUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={styles.accessBtn}
                          >
                            Download / Open ↗
                          </a>
                        ) : (
                          <span style={styles.pendingNote}>
                            Content coming soon
                          </span>
                        )
                      ) : (
                        <button
                          style={{
                            ...styles.buyBtn,
                            opacity: !canAfford || isBuying ? 0.6 : 1,
                            cursor: !canAfford || isBuying ? "not-allowed" : "pointer",
                          }}
                          disabled={!canAfford || isBuying}
                          title={!canAfford ? INSUFFICIENT_BALANCE_MSG : undefined}
                          onClick={() => openConfirm(tool)}
                        >
                          {isBuying ? "Processing…" : "Purchase"}
                        </button>
                      )}
                    </div>
                    {!owned && !canAfford && balance !== null && (
                      <p style={styles.insufficientNote}>
                        Top up your wallet in the Imperfectly app to purchase this.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}

const styles = {
  page: {
    maxWidth: 960,
    margin: "0 auto",
    padding: "24px 16px",
    fontFamily: "Inter, sans-serif",
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 24,
    flexWrap: "wrap",
    gap: 12,
  },
  title: { margin: 0, fontSize: 26, fontWeight: 700 },
  balanceChip: {
    background: "#fff7f0",
    border: "1px solid #FF6B22",
    borderRadius: 20,
    padding: "6px 16px",
    fontSize: 14,
    color: "#FF6B22",
  },
  tabBtn: {
    border: "none",
    borderRadius: 20,
    padding: "6px 16px",
    fontSize: 14,
    fontWeight: 600,
    cursor: "pointer",
  },
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
    gap: 20,
  },
  card: {
    background: "#fff",
    borderRadius: 12,
    border: "1px solid #eee",
    padding: 20,
    boxShadow: "0 2px 8px rgba(0,0,0,0.06)",
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  categoryBadge: {
    display: "inline-block",
    background: "#f0f0f0",
    borderRadius: 6,
    padding: "2px 8px",
    fontSize: 11,
    color: "#555",
  },
  audienceBadge: {
    display: "inline-block",
    background: "#fff0e8",
    borderRadius: 6,
    padding: "2px 8px",
    fontSize: 11,
    color: "#FF6B22",
  },
  ownedBadge: {
    display: "inline-block",
    background: "#e8f5e9",
    borderRadius: 6,
    padding: "2px 8px",
    fontSize: 11,
    color: "#2e7d32",
    fontWeight: 600,
  },
  toolName: { margin: "4px 0 0", fontSize: 17, fontWeight: 600 },
  toolDesc: { margin: 0, fontSize: 14, color: "#666", flex: 1 },
  cardFooter: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 8,
  },
  price: { fontSize: 18, fontWeight: 700, color: "#222" },
  buyBtn: {
    background: "#FF6B22",
    color: "#fff",
    border: "none",
    borderRadius: 8,
    padding: "8px 18px",
    fontSize: 14,
    fontWeight: 600,
    cursor: "pointer",
  },
  accessBtn: {
    display: "inline-block",
    background: "#2e7d32",
    color: "#fff",
    borderRadius: 8,
    padding: "8px 14px",
    fontSize: 13,
    fontWeight: 600,
    textDecoration: "none",
    whiteSpace: "nowrap",
  },
  pendingNote: {
    fontSize: 12,
    color: "#888",
    fontStyle: "italic",
  },
  cancelBtn: {
    background: "#f0f0f0",
    color: "#333",
    border: "none",
    borderRadius: 8,
    padding: "8px 18px",
    fontSize: 14,
    fontWeight: 600,
    cursor: "pointer",
  },
  retryBtn: {
    background: "#FF6B22",
    color: "#fff",
    border: "none",
    borderRadius: 8,
    padding: "8px 20px",
    fontSize: 14,
    cursor: "pointer",
    marginTop: 12,
  },
  insufficientNote: { margin: "4px 0 0", fontSize: 11, color: "#c0392b" },
  center: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    minHeight: 200,
  },
  spinner: {
    width: 36,
    height: 36,
    border: "3px solid #eee",
    borderTop: "3px solid #FF6B22",
    borderRadius: "50%",
    animation: "spin 0.8s linear infinite",
  },
  overlay: {
    position: "fixed",
    inset: 0,
    background: "rgba(0,0,0,0.4)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1000,
  },
  dialog: {
    background: "#fff",
    borderRadius: 14,
    padding: 28,
    width: "90%",
    maxWidth: 420,
    boxShadow: "0 8px 32px rgba(0,0,0,0.18)",
  },
  label: {
    display: "block",
    fontSize: 13,
    fontWeight: 600,
    marginBottom: 6,
    color: "#333",
  },
  select: {
    width: "100%",
    padding: "8px 10px",
    borderRadius: 8,
    border: "1px solid #ddd",
    fontSize: 14,
    background: "#fafafa",
    boxSizing: "border-box",
  },
  input: {
    width: "100%",
    padding: "8px 10px",
    borderRadius: 8,
    border: "1px solid #ddd",
    fontSize: 14,
    background: "#fafafa",
    boxSizing: "border-box",
  },
  toast: {
    position: "fixed",
    bottom: 24,
    right: 24,
    color: "#fff",
    borderRadius: 10,
    padding: "12px 22px",
    fontSize: 14,
    fontWeight: 600,
    zIndex: 2000,
    boxShadow: "0 4px 16px rgba(0,0,0,0.2)",
    maxWidth: 360,
  },
};
