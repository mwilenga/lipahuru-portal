"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import { ArrowLeft, ArrowRight, ShieldCheck } from "lucide-react";
import { apiFetch } from "@/lib/api";
import {
  consumeNextPath,
  homeForRole,
  saveSession,
} from "@/lib/auth";
import {
  clearLoginChallenge,
  getLoginChallenge,
  saveLoginChallenge,
} from "@/lib/login-challenge";
import Logo from "@/components/Logo";
import type { AuthUser, UserRole } from "@/types/api";

const CODE_LENGTH = 6;
const RESEND_COOLDOWN_SECONDS = 60;

export default function LoginVerifyPage() {
  const [digits, setDigits] = useState<string[]>(() =>
    Array.from({ length: CODE_LENGTH }, () => ""),
  );
  const [emailHint, setEmailHint] = useState("");
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(RESEND_COOLDOWN_SECONDS);
  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get("challengeId");
    const hintFromQuery = params.get("emailHint");
    const stored = getLoginChallenge();
    const id = fromQuery || stored.challengeId;
    const hint = hintFromQuery || stored.emailHint || "";

    if (!id) {
      window.location.replace("/login");
      return;
    }

    saveLoginChallenge(id, hint);
    setChallengeId(id);
    setEmailHint(hint);
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  const code = digits.join("");

  const verify = useCallback(
    async (value: string) => {
      if (!challengeId || value.length !== CODE_LENGTH || loading) return;

      setError("");
      setLoading(true);

      try {
        const data = await apiFetch<{
          token: string;
          role: UserRole;
          user: AuthUser;
        }>("/v1/login/verify", {
          method: "POST",
          body: JSON.stringify({
            challengeId,
            code: value,
          }),
        });

        clearLoginChallenge();
        saveSession(data.token, data.role, data.user);
        const next = consumeNextPath(data.role);
        window.location.assign(next ?? homeForRole(data.role));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Verification failed");
        setDigits(Array.from({ length: CODE_LENGTH }, () => ""));
        setLoading(false);
        inputsRef.current[0]?.focus();
      }
    },
    [challengeId, loading],
  );

  function updateDigit(index: number, raw: string) {
    const digit = raw.replace(/\D/g, "").slice(-1);
    const next = [...digits];
    next[index] = digit;
    setDigits(next);

    if (digit && index < CODE_LENGTH - 1) {
      inputsRef.current[index + 1]?.focus();
    }

    const joined = next.join("");
    if (joined.length === CODE_LENGTH) {
      void verify(joined);
    }
  }

  function onKeyDown(index: number, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Backspace" && !digits[index] && index > 0) {
      inputsRef.current[index - 1]?.focus();
    }
  }

  function onPaste(event: ClipboardEvent<HTMLInputElement>) {
    event.preventDefault();
    const pasted = event.clipboardData
      .getData("text")
      .replace(/\D/g, "")
      .slice(0, CODE_LENGTH);
    if (!pasted) return;

    const next = Array.from({ length: CODE_LENGTH }, (_, i) => pasted[i] ?? "");
    setDigits(next);
    const focusIndex = Math.min(pasted.length, CODE_LENGTH - 1);
    inputsRef.current[focusIndex]?.focus();

    if (pasted.length === CODE_LENGTH) {
      void verify(pasted);
    }
  }

  async function resend() {
    if (!challengeId || cooldown > 0 || resending) return;
    setResending(true);
    setError("");
    try {
      const data = await apiFetch<{
        challengeId: string;
        emailHint?: string;
      }>("/v1/login/resend-code", {
        method: "POST",
        body: JSON.stringify({ challengeId }),
      });
      setChallengeId(data.challengeId);
      if (data.emailHint) setEmailHint(data.emailHint);
      saveLoginChallenge(data.challengeId, data.emailHint ?? emailHint);
      setCooldown(RESEND_COOLDOWN_SECONDS);
      setDigits(Array.from({ length: CODE_LENGTH }, () => ""));
      inputsRef.current[0]?.focus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not resend code");
    } finally {
      setResending(false);
    }
  }

  function backToLogin() {
    clearLoginChallenge();
    window.location.assign("/login");
  }

  return (
    <div className="login-shell relative min-h-screen overflow-hidden">
      <div className="login-grid-overlay pointer-events-none absolute inset-0" />
      <div className="pointer-events-none absolute -left-24 top-1/4 h-72 w-72 rounded-full bg-amber-500/10 blur-3xl" />
      <div className="pointer-events-none absolute -right-16 bottom-1/4 h-96 w-96 rounded-full bg-violet-600/15 blur-3xl" />

      <div className="relative mx-auto flex min-h-screen max-w-7xl flex-col px-6 py-10 lg:flex-row lg:items-center lg:justify-between lg:gap-16 lg:px-12">
        <section className="mb-10 max-w-xl lg:mb-0">
          <div className="flex items-center gap-3">
            <Logo size={48} gradientId="lhMarkVerify" />
            <div>
              <div className="text-lg font-semibold tracking-tight text-white">
                LipaHuru
              </div>
              <div className="text-xs uppercase tracking-[0.22em] text-amber-200/70">
                Payment Gateway
              </div>
            </div>
          </div>

          <h1 className="mt-10 text-4xl font-semibold leading-[1.1] tracking-tight text-white sm:text-5xl">
            Confirm it&apos;s you.
            <span className="block bg-gradient-to-r from-amber-300 via-orange-300 to-violet-300 bg-clip-text text-transparent">
              Enter the email code.
            </span>
          </h1>

          <p className="mt-5 max-w-md text-base leading-relaxed text-slate-400">
            We sent a 6-digit verification code to keep every session protected.
          </p>
        </section>

        <section className="w-full max-w-md lg:shrink-0">
          <div className="login-card rounded-[1.75rem] p-8 sm:p-9">
            <div className="mb-6">
              <h2 className="text-2xl font-semibold text-white">
                Verification code
              </h2>
              <p className="mt-2 text-sm text-slate-400">
                Enter the code sent to{" "}
                <span className="text-slate-200">{emailHint || "your email"}</span>
                .
              </p>
            </div>

            <form
              onSubmit={(event) => {
                event.preventDefault();
                void verify(code);
              }}
              className="space-y-5"
            >
              <div className="flex justify-between gap-2">
                {digits.map((digit, index) => (
                  <input
                    key={index}
                    ref={(el) => {
                      inputsRef.current[index] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    autoComplete={index === 0 ? "one-time-code" : "off"}
                    maxLength={1}
                    value={digit}
                    disabled={loading}
                    onChange={(e) => updateDigit(index, e.target.value)}
                    onKeyDown={(e) => onKeyDown(index, e)}
                    onPaste={onPaste}
                    className="login-input h-12 w-11 rounded-xl text-center text-lg font-semibold tracking-widest sm:h-14 sm:w-12"
                    aria-label={`Digit ${index + 1}`}
                  />
                ))}
              </div>

              {error ? (
                <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
                  {error}
                </p>
              ) : null}

              <button
                type="submit"
                disabled={loading || code.length !== CODE_LENGTH}
                className="login-btn-primary flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm transition disabled:cursor-not-allowed"
              >
                {loading ? "Verifying..." : "Verify and continue"}
                {!loading ? <ArrowRight className="h-4 w-4" /> : null}
              </button>
            </form>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 text-sm">
              <button
                type="button"
                onClick={backToLogin}
                className="inline-flex items-center gap-1.5 text-slate-400 transition hover:text-slate-200"
              >
                <ArrowLeft className="h-4 w-4" />
                Back to login
              </button>
              <button
                type="button"
                disabled={cooldown > 0 || resending}
                onClick={() => void resend()}
                className="text-amber-200/90 transition hover:text-amber-100 disabled:cursor-not-allowed disabled:text-slate-500"
              >
                {resending
                  ? "Sending..."
                  : cooldown > 0
                    ? `Resend in ${cooldown}s`
                    : "Resend code"}
              </button>
            </div>

            <div className="mt-6 flex items-center gap-2 text-xs text-slate-500">
              <ShieldCheck className="h-3.5 w-3.5 text-amber-500/80" />
              <span>Code expires in 10 minutes · session only</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
