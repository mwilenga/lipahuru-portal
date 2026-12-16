"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { apiFetch } from "@/lib/api";
import {
  clearSession,
  consumeNextPath,
  getRole,
  getToken,
  homeForRole,
  rememberLoginDeepLink,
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

export default function LoginPage() {
  const [step, setStep] = useState<"credentials" | "verify">("credentials");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [loading, setLoading] = useState(false);

  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [emailHint, setEmailHint] = useState("");
  const [digits, setDigits] = useState<string[]>(() =>
    Array.from({ length: CODE_LENGTH }, () => ""),
  );
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    rememberLoginDeepLink();

    const params = new URLSearchParams(window.location.search);
    if (params.get("reason") === "idle") {
      clearSession();
      setInfo("Your session ended after 5 minutes of inactivity. Please sign in again.");
    }

    const fromQuery = params.get("challengeId");
    const hintFromQuery = params.get("emailHint");
    const stored = getLoginChallenge();
    const existingId = fromQuery || stored.challengeId;
    const existingHint = hintFromQuery || stored.emailHint || "";

    if (existingId) {
      saveLoginChallenge(existingId, existingHint);
      setChallengeId(existingId);
      setEmailHint(existingHint);
      setStep("verify");
      setCooldown(RESEND_COOLDOWN_SECONDS);
      return;
    }

    const role = getRole();
    const token = getToken();
    // Avoid login↔dashboard bounce when role is leftover but token is missing/invalid.
    if (!role || !token) {
      if (role || token) clearSession();
      return;
    }

    const next = consumeNextPath(role);
    window.location.replace(next ?? homeForRole(role));
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  useEffect(() => {
    if (step !== "verify") return;
    inputsRef.current[0]?.focus();
  }, [step]);

  const code = digits.join("");

  async function handleCredentialsSubmit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    event?.stopPropagation();

    // Prefer FormData so browser autofill values are used even if onChange missed them.
    const form = event?.currentTarget;
    const formData = form ? new FormData(form) : null;
    const emailValue = String(formData?.get("email") ?? email).trim();
    const passwordValue = String(formData?.get("password") ?? password);

    if (!emailValue || !passwordValue) {
      setError("Email and password are required.");
      return;
    }

    setEmail(emailValue);
    setPassword(passwordValue);
    setError("");
    setLoading(true);

    try {
      const data = await apiFetch<{
        requiresTwoFactor?: boolean;
        challengeId?: string;
        emailHint?: string;
      }>("/v1/login", {
        method: "POST",
        body: JSON.stringify({ email: emailValue, password: passwordValue }),
      });

      if (!data.requiresTwoFactor || !data.challengeId) {
        throw new Error("Unexpected login response. Please try again.");
      }

      const hint = data.emailHint ?? emailValue;
      clearSession();
      saveLoginChallenge(data.challengeId, hint);
      setChallengeId(data.challengeId);
      setEmailHint(hint);
      setDigits(Array.from({ length: CODE_LENGTH }, () => ""));
      setCooldown(RESEND_COOLDOWN_SECONDS);
      setPassword("");
      setStep("verify");
      // Keep verify step recoverable across refresh / HMR remounts.
      const params = new URLSearchParams({
        challengeId: data.challengeId,
        emailHint: hint,
      });
      window.history.replaceState(null, "", `/login?${params.toString()}`);
      setLoading(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
      setLoading(false);
    }
  }

  const verifyCode = useCallback(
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
      void verifyCode(joined);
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
      void verifyCode(pasted);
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

  function backToCredentials() {
    clearLoginChallenge();
    setChallengeId(null);
    setEmailHint("");
    setDigits(Array.from({ length: CODE_LENGTH }, () => ""));
    setError("");
    setStep("credentials");
  }

  return (
    <div className="login-shell relative min-h-screen overflow-hidden">
      <div className="login-grid-overlay pointer-events-none absolute inset-0" />
      <div className="pointer-events-none absolute -left-24 top-1/4 h-72 w-72 rounded-full bg-amber-500/10 blur-3xl" />
      <div className="pointer-events-none absolute -right-16 bottom-1/4 h-96 w-96 rounded-full bg-violet-600/15 blur-3xl" />

      <div className="relative mx-auto flex min-h-screen max-w-7xl flex-col px-6 py-10 lg:flex-row lg:items-center lg:justify-between lg:gap-16 lg:px-12">
        <section className="mb-10 max-w-xl lg:mb-0">
          <div className="flex items-center gap-3">
            <Logo size={48} gradientId="lhMarkLogin" />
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
            {step === "credentials" ? (
              <>
                Move money.
                <span className="block bg-gradient-to-r from-amber-300 via-orange-300 to-violet-300 bg-clip-text text-transparent">
                  Monitor everything.
                </span>
              </>
            ) : (
              <>
                Confirm it&apos;s you.
                <span className="block bg-gradient-to-r from-amber-300 via-orange-300 to-violet-300 bg-clip-text text-transparent">
                  Enter the email code.
                </span>
              </>
            )}
          </h1>

          <p className="mt-5 max-w-md text-base leading-relaxed text-slate-400">
            {step === "credentials"
              ? "Collections, disbursements and wallet balances across Tanzania's mobile money networks — in one operations console."
              : "We sent a 6-digit verification code to keep every session protected."}
          </p>

          {step === "credentials" ? (
            <div className="mt-8 flex flex-wrap gap-3">
              {["YAS", "Vodacom", "Halotel", "Airtel"].map((network) => (
                <span
                  key={network}
                  className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs font-medium text-slate-300"
                >
                  {network}
                </span>
              ))}
            </div>
          ) : null}

          <p className="mt-12 hidden text-sm text-slate-600 lg:block">
            © 2026 LipaHuru. All rights reserved.
          </p>
        </section>

        <section className="w-full max-w-md lg:shrink-0">
          <div className="login-card rounded-[1.75rem] p-8 sm:p-9">
            {step === "credentials" ? (
              <>
                <div className="mb-6">
                  <h2 className="text-2xl font-semibold text-white">Sign in</h2>
                  <p className="mt-2 text-sm text-slate-400">
                    Use your work email to open the merchant or admin dashboard.
                  </p>
                </div>

                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    void handleCredentialsSubmit(event);
                  }}
                  className="space-y-4"
                >
                  <div>
                    <label className="mb-2 block text-sm font-medium text-slate-300">
                      Email
                    </label>
                    <input
                      type="email"
                      name="email"
                      autoComplete="username"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                      placeholder="you@company.com"
                      className="login-input w-full rounded-xl px-4 py-2.5 text-sm transition"
                    />
                  </div>
                  <div>
                    <label className="mb-2 block text-sm font-medium text-slate-300">
                      Password
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? "text" : "password"}
                        name="password"
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                        className="login-input w-full rounded-xl px-4 py-2.5 pr-11 text-sm transition"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((value) => !value)}
                        aria-label={
                          showPassword ? "Hide password" : "Show password"
                        }
                        className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 transition hover:text-slate-300"
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {info ? (
                    <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                      {info}
                    </p>
                  ) : null}

                  {error ? (
                    <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
                      {error}
                    </p>
                  ) : null}

                  <button
                    type="submit"
                    disabled={loading}
                    className="login-btn-primary flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm transition disabled:cursor-not-allowed"
                  >
                    {loading ? "Signing in..." : "Continue"}
                    {!loading ? <ArrowRight className="h-4 w-4" /> : null}
                  </button>
                </form>

                <div className="mt-6 flex items-center gap-2 text-xs text-slate-500">
                  <Wallet className="h-3.5 w-3.5 text-amber-500/80" />
                  <span>Secured gateway session · HTTPS only</span>
                </div>
              </>
            ) : (
              <>
                <div className="mb-6">
                  <h2 className="text-2xl font-semibold text-white">
                    Verification code
                  </h2>
                  <p className="mt-2 text-sm text-slate-400">
                    Enter the code sent to{" "}
                    <span className="text-slate-200">
                      {emailHint || "your email"}
                    </span>
                    .
                  </p>
                </div>

                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    void verifyCode(code);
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
                    onClick={backToCredentials}
                    className="inline-flex items-center gap-1.5 text-slate-400 transition hover:text-slate-200"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    Back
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
              </>
            )}
          </div>

          <p className="mt-6 text-center text-sm text-slate-600 lg:hidden">
            © 2026 LipaHuru
          </p>
        </section>
      </div>
    </div>
  );
}
