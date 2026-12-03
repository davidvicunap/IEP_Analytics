"use client";

import { useId, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { LangToggle, ThemeToggle } from "./Toggles";
import { CheckIcon, FileTextIcon, LogoMark, NotebookIcon } from "./icons";
import { fill } from "@/lib/i18n";

const INFO = "bg-info-bg text-info ring-1 ring-sky-200 dark:ring-sky-800";

type Status = "idle" | "checking" | "invalid" | "closed" | "rate_limited" | "error";

export default function BetaGate({ next }: { next: string }) {
  const { t } = useI18n();
  const id = useId();
  const [code, setCode] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [waitS, setWaitS] = useState<number | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || status === "checking") return;
    setStatus("checking");
    try {
      const res = await fetch("/api/beta", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      if (res.ok) {
        // Full navigation so the gate re-checks the new cookie on the server.
        window.location.assign(next);
        return;
      }
      if (res.status === 429) {
        const ra = Number(res.headers.get("Retry-After"));
        setWaitS(Number.isFinite(ra) && ra > 0 ? Math.ceil(ra) : null);
        setStatus("rate_limited");
        return;
      }
      setStatus(res.status === 401 ? "invalid" : res.status === 503 ? "closed" : "error");
    } catch {
      setStatus("error");
    }
  };

  const message =
    status === "invalid"
      ? t.beta.invalid
      : status === "closed"
        ? t.beta.closed
        : status === "rate_limited"
          ? waitS
            ? fill(t.beta.rateLimitedWait, { n: waitS })
            : t.beta.rateLimited
          : status === "error"
            ? t.beta.error
            : null;

  const points = [
    { Icon: FileTextIcon, text: t.beta.points[0], tone: INFO },
    { Icon: NotebookIcon, text: t.beta.points[1], tone: INFO },
    { Icon: CheckIcon, text: t.beta.points[2], tone: "bg-up-bg text-up ring-1 ring-sage-200 dark:ring-sage-800" },
  ];

  return (
    <div className="flex min-h-dvh flex-col px-4">
      <header className="mx-auto flex w-full max-w-5xl justify-end gap-2 pt-4">
        <LangToggle />
        <ThemeToggle />
      </header>
      <main id="main" className="flex flex-1 items-center py-10">
        {/* Phones: who we are, the code, then what's inside. Wide screens: the pitch left, the code right. */}
        <div className="mx-auto grid w-full max-w-5xl gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:gap-x-16">
          <div className="max-w-[34rem]">
            <div className="flex items-center gap-2 text-lg font-semibold tracking-tight">
              <LogoMark size={28} />
              <span>
                IEP <span className="font-normal text-muted-foreground">Investment Edge Platform</span>
              </span>
            </div>
            <p className="mt-8 inline-flex h-6 items-center rounded-full border border-border-strong px-2.5 font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
              {t.beta.title}
            </p>
            <h1 className="mt-3 text-[2rem] leading-[1.1] sm:text-[2.75rem]">{t.beta.tagline}</h1>
            <p className="mt-4 max-w-[52ch] text-[15px] leading-relaxed text-muted-foreground">{t.beta.text}</p>
          </div>
          <div className="w-full rounded-xl border border-border bg-card p-6 sm:p-8 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-center">
            <form onSubmit={submit} className="space-y-3" noValidate>
              <label htmlFor={`${id}-code`} className="block text-sm font-medium">
                {t.beta.label}
              </label>
              <input
                id={`${id}-code`}
                name="code"
                type="text"
                inputMode="text"
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                placeholder="IEP-XXXX-XXXX-XXXX"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  if (status !== "checking") setStatus("idle");
                }}
                aria-invalid={status === "invalid"}
                aria-describedby={message ? `${id}-msg` : undefined}
                className="num w-full h-12 rounded-lg border border-input bg-card px-3 text-base tracking-wider placeholder:text-muted-foreground focus:border-ring outline-none"
              />
              {message && (
                <p id={`${id}-msg`} role="alert" className="text-sm text-down">
                  {message}
                </p>
              )}
              <button
                type="submit"
                disabled={status === "checking" || !code.trim()}
                aria-busy={status === "checking"}
                className="w-full h-12 inline-flex items-center justify-center gap-2 rounded-lg bg-primary text-primary-foreground font-semibold disabled:opacity-60"
              >
                {status === "checking" && (
                  <span className="h-4 w-4 rounded-full border-2 border-current border-t-transparent animate-spin motion-reduce:animate-none" aria-hidden="true" />
                )}
                {status === "checking" ? t.beta.checking : t.beta.submit}
              </button>
            </form>
            <p className="mt-6 text-xs text-muted-foreground">{t.beta.noCode}</p>
          </div>
          <ul aria-label={t.beta.pointsLabel} className="max-w-[34rem] space-y-4">
            {points.map(({ Icon, text, tone }) => (
              <li key={text} className="flex items-start gap-3 text-[15px] leading-relaxed">
                <span className={`grid size-8 shrink-0 place-items-center rounded-full ${tone}`} aria-hidden="true">
                  <Icon size={16} />
                </span>
                <span className="pt-1">{text}</span>
              </li>
            ))}
          </ul>
        </div>
      </main>
      <footer className="pb-6 text-center text-xs text-muted-foreground">{t.app.disclaimer}</footer>
    </div>
  );
}
