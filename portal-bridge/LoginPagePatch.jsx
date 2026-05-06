/**
 * LoginPagePatch.jsx — SSO failure banner for the portal login page
 *
 * When the SSO bridge rejects a token (expired, already used, tampered)
 * it redirects to `/?reason=invalid_token`. Add this component to your
 * portal's login page to show a clear, friendly message to the user.
 *
 * USAGE
 * -----
 * Option A — drop-in banner component (recommended)
 *
 *   import { SsoBanner } from './LoginPagePatch';
 *
 *   // Inside your login page JSX, above the form:
 *   <SsoBanner />
 *
 * Option B — use the hook if you need access to the message string
 *
 *   import { useSsoFailureReason } from './LoginPagePatch';
 *
 *   const message = useSsoFailureReason();
 *   if (message) return <div className="alert">{message}</div>;
 *
 * Option C — plain JS (no React, e.g. server-rendered login page)
 *   Paste the snippet at the bottom of this file into your login page's
 *   <script> block.
 */

import { useEffect, useState } from 'react';

const REASON_MESSAGES = {
  invalid_token: 'Your session link has expired or has already been used. Please log in below.',
  token_expired: 'Your session link has expired. Please log in below.',
  already_used:  'This session link has already been used. Please log in below.',
};

const DEFAULT_MESSAGE = 'Your session link is no longer valid. Please log in below.';

/**
 * Returns a human-readable message for the current ?reason= query param,
 * or null if the param is absent / not an SSO failure reason.
 */
export function useSsoFailureReason() {
  const [message, setMessage] = useState(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const reason = params.get('reason');
    if (!reason) return;
    setMessage(REASON_MESSAGES[reason] ?? DEFAULT_MESSAGE);
    // Clean up the URL without adding a history entry so the banner
    // disappears if the user refreshes or navigates back.
    const clean = window.location.pathname;
    window.history.replaceState(null, '', clean);
  }, []);

  return message;
}

/**
 * Drop-in banner that renders a styled warning when ?reason= is present.
 * Renders nothing when there is no failure reason.
 */
export function SsoBanner() {
  const message = useSsoFailureReason();
  if (!message) return null;

  return (
    <div role="alert" style={bannerStyle}>
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        style={{ flexShrink: 0, marginTop: 1 }}
      >
        <circle cx="12" cy="12" r="10" stroke="#92400e" strokeWidth="2" />
        <path d="M12 8v4" stroke="#92400e" strokeWidth="2" strokeLinecap="round" />
        <circle cx="12" cy="16" r="1" fill="#92400e" />
      </svg>
      <span>{message}</span>
    </div>
  );
}

const bannerStyle = {
  display:        'flex',
  alignItems:     'flex-start',
  gap:            10,
  padding:        '12px 16px',
  marginBottom:   20,
  borderRadius:   10,
  background:     '#fffbeb',
  border:         '1px solid #fbbf24',
  color:          '#92400e',
  fontSize:       14,
  lineHeight:     1.5,
  fontFamily:     'Inter, system-ui, sans-serif',
};

export default SsoBanner;

/*
 * ── Option C: plain-JS snippet (no React) ────────────────────────────────────
 *
 * Paste this inside a <script> tag at the end of your server-rendered login
 * page body. It reads ?reason= from the URL and injects a banner above the
 * login form.
 *
 * Requires: a <div id="sso-banner-mount"></div> placed above your login form.
 *
 * <script>
 * (function () {
 *   var MESSAGES = {
 *     invalid_token: 'Your session link has expired or has already been used. Please log in below.',
 *     token_expired: 'Your session link has expired. Please log in below.',
 *     already_used:  'This session link has already been used. Please log in below.',
 *   };
 *   var DEFAULT = 'Your session link is no longer valid. Please log in below.';
 *
 *   var params = new URLSearchParams(window.location.search);
 *   var reason = params.get('reason');
 *   if (!reason) return;
 *
 *   var msg  = MESSAGES[reason] || DEFAULT;
 *   var mount = document.getElementById('sso-banner-mount');
 *   if (!mount) return;
 *
 *   mount.innerHTML =
 *     '<div role="alert" style="display:flex;align-items:flex-start;gap:10px;' +
 *     'padding:12px 16px;margin-bottom:20px;border-radius:10px;' +
 *     'background:#fffbeb;border:1px solid #fbbf24;color:#92400e;' +
 *     'font-size:14px;line-height:1.5;font-family:Inter,system-ui,sans-serif;">' +
 *     '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true" style="flex-shrink:0;margin-top:1px">' +
 *     '<circle cx="12" cy="12" r="10" stroke="#92400e" stroke-width="2"/>' +
 *     '<path d="M12 8v4" stroke="#92400e" stroke-width="2" stroke-linecap="round"/>' +
 *     '<circle cx="12" cy="16" r="1" fill="#92400e"/></svg>' +
 *     '<span>' + msg.replace(/</g, '&lt;') + '</span></div>';
 *
 *   // Remove ?reason from URL without a history entry
 *   window.history.replaceState(null, '', window.location.pathname);
 * })();
 * </script>
 */
