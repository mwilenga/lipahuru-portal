"use client";

import { useEffect } from "react";

/**
 * Legacy route: keep for old bookmarks/links.
 * Challenge handoff now stays on /login (same-page step).
 */
export default function LoginVerifyRedirectPage() {
  useEffect(() => {
    const params = window.location.search;
    window.location.replace(`/login${params}`);
  }, []);

  return (
    <div className="login-shell flex min-h-screen items-center justify-center text-sm text-slate-400">
      Redirecting to verification…
    </div>
  );
}
