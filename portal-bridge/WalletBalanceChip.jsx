/**
 * WalletBalanceChip.jsx — App wallet balance in the portal nav bar
 *
 * Drop into your portal's nav/header component. The chip shows the user's
 * current Imperfectly app wallet balance and refreshes after each purchase
 * via a shared React context (WalletProvider, useWallet).
 *
 * Usage:
 *   import { WalletProvider } from "./WalletBalanceChip";
 *   // Wrap your app (or layout) in <WalletProvider apiFetch={apiFetch} />
 *
 *   import { WalletBalanceChip } from "./WalletBalanceChip";
 *   // In your nav: <WalletBalanceChip />
 *
 *   import { useWallet } from "./WalletBalanceChip";
 *   // After a purchase: const { refresh } = useWallet(); await refresh();
 *
 * `apiFetch(path, options)` should be a portal helper that proxies requests
 * through a portal server route that injects X-Bridge-Secret automatically
 * (see portal-bridge/README.md Step 6 for the proxy route example).
 */

import { createContext, useContext, useState, useEffect, useCallback } from "react";

const WalletCtx = createContext(null);

export function WalletProvider({ children, apiFetch, userEmail }) {
  const [balance, setBalance]   = useState(null);
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState(false);

  const refresh = useCallback(async () => {
    if (!userEmail || !apiFetch) return;
    setLoading(true);
    setError(false);
    try {
      const res = await apiFetch("/api/bridge/wallet-balance", {
        headers: { "X-User-Email": userEmail },
      });
      if (!res.ok) throw new Error("balance fetch failed");
      const data = await res.json();
      setBalance(data.balance);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [userEmail, apiFetch]);

  useEffect(() => { refresh(); }, [refresh]);

  return (
    <WalletCtx.Provider value={{ balance, loading, error, refresh }}>
      {children}
    </WalletCtx.Provider>
  );
}

export function useWallet() {
  const ctx = useContext(WalletCtx);
  if (!ctx) throw new Error("useWallet must be used within <WalletProvider>");
  return ctx;
}

function formatBalance(paise) {
  return `₹${(paise / 100).toFixed(2)}`;
}

export function WalletBalanceChip({ onClick }) {
  const { balance, loading, error } = useWallet();

  let label;
  if (loading && balance === null) label = "…";
  else if (error && balance === null) label = "—";
  else if (balance !== null) label = formatBalance(balance);
  else label = "—";

  return (
    <button
      style={chipStyle}
      onClick={onClick}
      title="App wallet balance — top up in the Imperfectly app"
      aria-label={`Wallet balance: ${label}`}
    >
      <WalletIcon />
      <span style={{ marginLeft: 6, fontWeight: 600, fontSize: 13 }}>
        {label}
      </span>
    </button>
  );
}

function WalletIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="2" y="6" width="20" height="14" rx="3" stroke="#FF6B22" strokeWidth="2" />
      <path d="M2 10h20" stroke="#FF6B22" strokeWidth="2" />
      <circle cx="17" cy="15" r="1.5" fill="#FF6B22" />
    </svg>
  );
}

const chipStyle = {
  display: "inline-flex",
  alignItems: "center",
  background: "#fff7f0",
  border: "1px solid #FF6B22",
  borderRadius: 20,
  padding: "5px 14px",
  color: "#FF6B22",
  cursor: "pointer",
  fontFamily: "Inter, sans-serif",
  fontSize: 13,
  lineHeight: 1,
  userSelect: "none",
  whiteSpace: "nowrap",
};
