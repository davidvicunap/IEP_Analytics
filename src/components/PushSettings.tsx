"use client";

// Alerts on this phone or browser: turn on (with the iPhone and blocked-permission cases said
// plainly), send a test, turn off. `variant="prompt"` is the one-line offer shown after a plan is
// saved: it only appears when this device could turn alerts on and hasn't. `variant="hub"` is the
// home page's: the setup panel until this device gets alerts, then one line that opens the
// settings in a sheet (`knownOn`: the server saw this browser's "alerts on" cookie, so the line's
// place is kept while the browser is asked).
import { useEffect, useState } from "react";
import { PUSH_ON_COOKIE, rememberOnPage } from "@/lib/hubCookies";
import { useI18n } from "@/lib/i18n";
import { disablePush, enablePush, readPushStatus, resyncPush, sendTestPush, type PushIssue, type PushStatus } from "@/lib/pushClient";
import { track } from "@/lib/track";
import { CloseIcon } from "./icons";
import { IssueNote, Panel, Skeleton, StatusMessage, buttonClass } from "./ui";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "./ui/sheet";

type Busy = null | "enable" | "disable" | "test";
type Note = null | { kind: "issue"; issue: PushIssue; retry: () => void } | { kind: "sent"; devices: number; sent: number };

export default function PushSettings({ variant = "panel", knownOn = false }: { variant?: "panel" | "prompt" | "hub"; knownOn?: boolean }) {
  const { t, lang } = useI18n();
  const P = t.push;
  const [status, setStatus] = useState<PushStatus | "checking">("checking");
  const [busy, setBusy] = useState<Busy>(null);
  const [note, setNote] = useState<Note>(null);
  const [enabledHere, setEnabledHere] = useState(false);
  const [sheet, setSheet] = useState(false);

  useEffect(() => {
    let live = true;
    readPushStatus().then((s) => {
      if (!live) return;
      setStatus(s);
      rememberOnPage(PUSH_ON_COOKIE, s === "on" ? "1" : null);
      // The account may have dropped this device (or its language changed): save it again.
      if (s === "on") resyncPush(lang);
    });
    return () => {
      live = false;
    };
  }, [lang]);

  const enable = async () => {
    setBusy("enable");
    setNote(null);
    const r = await enablePush(lang);
    setBusy(null);
    if (r.ok) {
      setStatus("on");
      setEnabledHere(true);
      rememberOnPage(PUSH_ON_COOKIE, "1");
      track("alerts_push_on");
    } else if (r.issue === "denied") setStatus("denied");
    else if (r.issue !== "dismissed") setNote({ kind: "issue", issue: r.issue, retry: enable });
  };
  const disable = async () => {
    setBusy("disable");
    setNote(null);
    const r = await disablePush();
    setBusy(null);
    if (r.ok) {
      setStatus("off");
      rememberOnPage(PUSH_ON_COOKIE, null);
    } else setNote({ kind: "issue", issue: r.issue, retry: disable });
  };
  const test = async () => {
    setBusy("test");
    setNote(null);
    const r = await sendTestPush();
    setBusy(null);
    setNote(r.ok ? { kind: "sent", devices: r.data.devices, sent: r.data.sent } : { kind: "issue", issue: r.error, retry: test });
  };

  const issueView = (n: Extract<Note, { kind: "issue" }>) =>
    n.issue === "subscribe_failed" || n.issue === "denied" || n.issue === "dismissed" ? (
      <StatusMessage
        tone="warn"
        action={
          <button type="button" onClick={n.retry} className={buttonClass("secondary", true)}>
            {P.retry}
          </button>
        }
      >
        {P.failed}
      </StatusMessage>
    ) : (
      <IssueNote issue={n.issue} onRetry={n.retry} />
    );

  if (variant === "prompt") {
    if (status !== "off" && !(status === "on" && enabledHere)) return null;
    return (
      <div className="space-y-2" data-testid="push-prompt">
        {status === "on" && <StatusMessage>{P.on}</StatusMessage>}
        {status === "off" && (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="text-muted-foreground">{P.prompt}</span>
            <button type="button" onClick={enable} disabled={busy !== null} className={buttonClass("secondary", true)}>
              {busy === "enable" ? P.enabling : P.promptAction}
            </button>
          </div>
        )}
        {note?.kind === "issue" && issueView(note)}
      </div>
    );
  }

  const device = (
          <div className="space-y-3" data-testid="push-settings">
            {status === "checking" ? (
              <Skeleton className="h-11 w-64" />
            ) : status === "unsupported" ? (
              <StatusMessage>{P.unsupported}</StatusMessage>
            ) : status === "ios" ? (
              <StatusMessage>{P.ios}</StatusMessage>
            ) : status === "denied" ? (
              <StatusMessage tone="warn">{P.denied}</StatusMessage>
            ) : status === "off" ? (
              <button type="button" onClick={enable} disabled={busy !== null} className={buttonClass("secondary", true)}>
                {busy === "enable" ? P.enabling : P.enable}
              </button>
            ) : (
              <>
                <p className="text-sm font-medium" role="status">
                  {P.on}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={test} disabled={busy !== null} className={buttonClass("secondary", true)}>
                    {busy === "test" ? P.testing : P.test}
                  </button>
                  <button type="button" onClick={disable} disabled={busy !== null} className={buttonClass("secondary", true)}>
                    {P.off}
                  </button>
                </div>
              </>
            )}
            {note?.kind === "sent" && <StatusMessage tone={note.sent > 0 ? "info" : "warn"}>{note.devices === 0 ? P.testNone : note.sent === 0 ? P.testFailed : P.testSent}</StatusMessage>}
            {note?.kind === "issue" && issueView(note)}
            <p className="text-xs text-muted-foreground">{P.when}</p>
          </div>
  );

  // The home page once this device gets alerts (and not just now: then the test button stays in view).
  // An open sheet stays put whatever is done in it; once closed, alerts turned off bring the setup panel back.
  const short = variant === "hub" && (sheet || (!enabledHere && (status === "on" || (status === "checking" && knownOn))));
  if (short)
    return (
      <section aria-label={P.channelsTitle} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line pt-4" data-testid="push-short">
        {status === "checking" ? <Skeleton className="h-4 w-56" /> : <p className="text-sm text-muted-foreground">{status === "on" ? P.onShort : P.offShort}</p>}
        <button type="button" onClick={() => setSheet(true)} disabled={status === "checking"} className={buttonClass("secondary", true)}>
          {P.settings}
        </button>
        <Sheet open={sheet} onOpenChange={setSheet}>
          <SheetContent side="right" className="gap-0 overflow-auto p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] data-[side=right]:w-full data-[side=right]:sm:max-w-md">
            <div className="flex items-start justify-between gap-3">
              <SheetTitle className="pt-2.5 text-base font-semibold">{P.channelsTitle}</SheetTitle>
              <button type="button" onClick={() => setSheet(false)} className="-mr-2 grid h-11 w-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted" aria-label={P.close}>
                <CloseIcon size={18} />
              </button>
            </div>
            <SheetDescription className="mt-1 max-w-[60ch] text-sm leading-relaxed text-muted-foreground">{P.intro}</SheetDescription>
            <h3 className="mt-6 mb-2 text-sm font-semibold">{P.deviceTitle}</h3>
            {device}
          </SheetContent>
        </Sheet>
      </section>
    );

  return (
    <Panel title={P.channelsTitle} description={P.intro} id="push">
      <div className="space-y-6">
        <section aria-labelledby="alerts-device">
          <h3 id="alerts-device" className="mb-2 text-sm font-semibold">
            {P.deviceTitle}
          </h3>
          {device}
        </section>
      </div>
    </Panel>
  );
}
