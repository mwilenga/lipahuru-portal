const CHALLENGE_ID_KEY = "lipahuru_login_challenge_id";
const EMAIL_HINT_KEY = "lipahuru_login_email_hint";

export function saveLoginChallenge(challengeId: string, emailHint: string): void {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(CHALLENGE_ID_KEY, challengeId);
  sessionStorage.setItem(EMAIL_HINT_KEY, emailHint);
}

export function getLoginChallenge(): {
  challengeId: string | null;
  emailHint: string | null;
} {
  if (typeof window === "undefined") {
    return { challengeId: null, emailHint: null };
  }

  return {
    challengeId: sessionStorage.getItem(CHALLENGE_ID_KEY),
    emailHint: sessionStorage.getItem(EMAIL_HINT_KEY),
  };
}

export function clearLoginChallenge(): void {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(CHALLENGE_ID_KEY);
  sessionStorage.removeItem(EMAIL_HINT_KEY);
}
