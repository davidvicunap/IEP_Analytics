import { describe, expect, it } from "vitest";
import { ALERTS_HEIGHT_COOKIE, FOLLOWED_COOKIE, MAX_RESERVED_PX, PUSH_ON_COOKIE, followedFromCookie, pushWasOn, reservedAlertsHeight } from "./hubCookies";

const jar = (cookies: Record<string, string>) => ({ get: (name: string) => (name in cookies ? { value: cookies[name] } : undefined) });

describe("the home page's remembered layout", () => {
  it("keeps the alerts box's last height: whole px up to the cap, anything else is none", () => {
    expect(reservedAlertsHeight(jar({ [ALERTS_HEIGHT_COOKIE]: "212" }))).toBe(212);
    expect(reservedAlertsHeight(jar({ [ALERTS_HEIGHT_COOKIE]: String(MAX_RESERVED_PX) }))).toBe(MAX_RESERVED_PX);
    for (const bad of ["0", "-40", "12.5", "abc", "", String(MAX_RESERVED_PX + 1), "1e3"]) expect(reservedAlertsHeight(jar({ [ALERTS_HEIGHT_COOKIE]: bad }))).toBe(0);
    expect(reservedAlertsHeight(jar({}))).toBe(0);
  });

  it("knows alerts were on only from its own value", () => {
    expect(pushWasOn(jar({ [PUSH_ON_COOKIE]: "1" }))).toBe(true);
    expect(pushWasOn(jar({ [PUSH_ON_COOKIE]: "true" }))).toBe(false);
    expect(pushWasOn(jar({}))).toBe(false);
  });

  it("reads the followed list's copy: valid tickers once each; unknown when there's no copy", () => {
    expect(followedFromCookie(jar({ [FOLLOWED_COOKIE]: "MSFT,ko,MSFT,<b>,BRK.B" }))).toEqual(["MSFT", "KO", "BRK.B"]);
    expect(followedFromCookie(jar({ [FOLLOWED_COOKIE]: "" }))).toEqual([]); // known to be empty
    expect(followedFromCookie(jar({}))).toBeNull();
  });
});
