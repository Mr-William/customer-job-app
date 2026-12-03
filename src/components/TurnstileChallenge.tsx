"use client";

import { useEffect, useRef, useState } from "react";

type TurnstileApi = {
  render: (container: HTMLElement, options: {
    sitekey: string;
    action: string;
    callback: (token: string) => void;
    "expired-callback": () => void;
    "error-callback": () => boolean;
  }) => string;
  remove: (id: string) => void;
};

declare global {
  interface Window { turnstile?: TurnstileApi }
}

let scriptPromise: Promise<TurnstileApi> | null = null;
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!scriptPromise) {
    scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.onload = () => window.turnstile ? resolve(window.turnstile) : reject(new Error("Verification failed to load"));
      script.onerror = () => { script.remove(); reject(new Error("Verification failed to load")); };
      document.head.appendChild(script);
    }).catch((error) => { scriptPromise = null; throw error; });
  }
  return scriptPromise;
}

export default function TurnstileChallenge({ siteKey, action, onToken }: {
  siteKey: string;
  action: "login" | "register";
  onToken: (token: string) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    let widget: string | undefined;
    let api: TurnstileApi | undefined;
    void loadTurnstile().then((loaded) => {
      if (!active || !container.current) return;
      api = loaded;
      widget = loaded.render(container.current, {
        sitekey: siteKey,
        action,
        callback: (token) => { if (active) { setError(""); onToken(token); } },
        "expired-callback": () => { if (active) { onToken(""); setError("Verification expired. Please retry."); } },
        "error-callback": () => { if (active) { onToken(""); setError("Verification could not load. Please retry."); } return true; },
      });
    }).catch(() => { if (active) setError("Verification could not load. Please retry."); });
    return () => { active = false; if (api && widget) api.remove(widget); };
  }, [siteKey, action, onToken, attempt]);

  return (
    <div>
      <div ref={container} />
      {error && <p className="text-sm" role="alert">{error} <button type="button" onClick={() => { setError(""); onToken(""); setAttempt((n) => n + 1); }}>Retry verification</button></p>}
    </div>
  );
}
