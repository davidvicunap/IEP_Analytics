"""Independent reference values for src/lib/forensic.ts (src/lib/forensic.test.ts).

Written from the papers' definitions, not translated from the TypeScript:

  - Piotroski (2000), Journal of Accounting Research 38: nine binary signals.
  - Altman (1968), Journal of Finance 23(4): Z = 1.2 X1 + 1.4 X2 + 3.3 X3 + 0.6 X4 + 1.0 X5.
  - Altman Z'' (Altman, Hartzell and Peck 1995): 6.56 X1 + 3.26 X2 + 6.72 X3 + 1.05 X4.
  - Beneish (1999), Financial Analysts Journal 55(5): the eight-variable M-score, with total
    accruals in the cash-flow form of Beneish, Lee and Nichols (2013).

The statements are a made-up manufacturer over four fiscal years (figures in millions), chosen
so that signals fall on both sides. Run it to refresh the fixture:

    python3 scripts/reference/forensic_reference.py > src/lib/__fixtures__/forensic-reference.json
"""
import json

YEARS = [
    {"end": "2022-12-31", "label": "FY2022"},
    {"end": "2023-12-31", "label": "FY2023"},
    {"end": "2024-12-31", "label": "FY2024"},
    {"end": "2025-12-31", "label": "FY2025"},
]

S = {
    "revenue":            [1000, 1100, 1180, 1150],
    "costOfRevenue":      [600, 650, 690, 700],
    "sga":                [150, 160, 175, 180],
    "operatingIncome":    [130, 160, 170, 140],
    "netIncome":          [90, 115, 120, 95],
    "dilutedShares":      [100, 98, 99, 101],
    "receivables":        [120, 130, 150, 170],
    "currentAssets":      [400, 430, 460, 470],
    "ppe":                [500, 520, 540, 550],
    "totalAssets":        [1200, 1260, 1330, 1380],
    "currentLiabilities": [250, 260, 300, 330],
    "totalLiabilities":   [650, 660, 700, 760],
    "longTermDebt":       [300, 290, 280, 300],
    "retainedEarnings":   [350, 420, 480, 520],
    "equity":             [550, 600, 630, 620],
    "operatingCashFlow":  [140, 150, 110, 120],
    "depreciation":       [50, 55, 58, 60],
}
# Shares x closing price on each fiscal year's last trading day.
MARKET_VALUE = {"2022-12-31": 1500, "2023-12-31": 1800, "2024-12-31": 1650, "2025-12-31": 1200}


def v(k, i):
    return S[k][i]


def piotroski(t):
    p = t - 1

    def roa(i):
        return v("netIncome", i) / v("totalAssets", i - 1)

    def lev(i):
        return v("longTermDebt", i) / ((v("totalAssets", i) + v("totalAssets", i - 1)) / 2)

    def cr(i):
        return v("currentAssets", i) / v("currentLiabilities", i)

    def gm(i):
        return (v("revenue", i) - v("costOfRevenue", i)) / v("revenue", i)

    def turn(i):
        return v("revenue", i) / v("totalAssets", i - 1)

    cfo = v("operatingCashFlow", t) / v("totalAssets", p)
    signals = {
        "roa": 1 if roa(t) > 0 else 0,
        "cfo": 1 if cfo > 0 else 0,
        "deltaRoa": 1 if roa(t) > roa(p) else 0,
        "accrual": 1 if cfo > roa(t) else 0,
        "deltaLeverage": 1 if lev(t) < lev(p) else 0,
        "deltaLiquidity": 1 if cr(t) > cr(p) else 0,
        "noDilution": 1 if v("dilutedShares", t) <= v("dilutedShares", p) else 0,
        "deltaMargin": 1 if gm(t) > gm(p) else 0,
        "deltaTurnover": 1 if turn(t) > turn(p) else 0,
    }
    return {"label": YEARS[t]["label"], "value": sum(signals.values()), "points": signals}


def altman(t, model):
    ta = v("totalAssets", t)
    x = {
        "x1": (v("currentAssets", t) - v("currentLiabilities", t)) / ta,
        "x2": v("retainedEarnings", t) / ta,
        "x3": v("operatingIncome", t) / ta,
    }
    if model == "z":
        x["x4"] = MARKET_VALUE[YEARS[t]["end"]] / v("totalLiabilities", t)
        x["x5"] = v("revenue", t) / ta
        z = 1.2 * x["x1"] + 1.4 * x["x2"] + 3.3 * x["x3"] + 0.6 * x["x4"] + 1.0 * x["x5"]
        zone = "safe" if z > 2.99 else "distress" if z < 1.81 else "grey"
    else:
        x["x4"] = v("equity", t) / v("totalLiabilities", t)
        z = 6.56 * x["x1"] + 3.26 * x["x2"] + 6.72 * x["x3"] + 1.05 * x["x4"]
        zone = "safe" if z > 2.6 else "distress" if z < 1.1 else "grey"
    return {"label": YEARS[t]["label"], "value": z, "zone": zone, "parts": x}


def beneish(t):
    p = t - 1
    rev = lambda i: v("revenue", i)
    gm = lambda i: (rev(i) - v("costOfRevenue", i)) / rev(i)
    aq = lambda i: 1 - (v("currentAssets", i) + v("ppe", i)) / v("totalAssets", i)
    dep = lambda i: v("depreciation", i) / (v("depreciation", i) + v("ppe", i))
    lvg = lambda i: (v("currentLiabilities", i) + v("longTermDebt", i)) / v("totalAssets", i)
    idx = {
        "dsri": (v("receivables", t) / rev(t)) / (v("receivables", p) / rev(p)),
        "gmi": gm(p) / gm(t),
        "aqi": aq(t) / aq(p),
        "sgi": rev(t) / rev(p),
        "depi": dep(p) / dep(t),
        "sgai": (v("sga", t) / rev(t)) / (v("sga", p) / rev(p)),
        "tata": (v("netIncome", t) - v("operatingCashFlow", t)) / v("totalAssets", t),
        "lvgi": lvg(t) / lvg(p),
    }
    w = {"dsri": 0.92, "gmi": 0.528, "aqi": 0.404, "sgi": 0.892, "depi": 0.115, "sgai": -0.172, "tata": 4.679, "lvgi": -0.327}
    m = -4.84 + sum(w[k] * idx[k] for k in idx)
    return {"label": YEARS[t]["label"], "value": m, "zone": "flag" if m > -1.78 else "clear", "indexes": idx}


out = {
    "years": YEARS,
    "lines": S,
    "marketValue": MARKET_VALUE,
    "piotroski": [piotroski(t) for t in (2, 3)],
    "altmanZ": [altman(t, "z") for t in range(4)],
    "altmanZ2": [altman(t, "z2") for t in range(4)],
    "beneish": [beneish(t) for t in (1, 2, 3)],
}
print(json.dumps(out, indent=2))
