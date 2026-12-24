"""확신 예측: 장이 끝난 뒤 75종목을 계산해서 확신이 큰 것만 하루 최대 5개 골라 data/game.json에 적는다.

    python auto.py                     # 계산해 보여 주기만
    python auto.py --date 2026-12-23   # 그날 종가 기준으로 다시 계산해 보기
    python auto.py --save              # 기록까지 (collect.py가 평일 18시 수집 때 자동으로 부른다)

방법 (2026-12-24 검증, 국내 75종목 2014~2026년, '그때까지의 자료만으로' 채점)
  - 기준: 그날 15:30 정규장 종가 → 3거래일 뒤 정규장 종가. 재료(최근 등락, 이평선 거리, 변동폭, 거래량, 코스피,
    섹터, 환율, VIX)를 로지스틱 회귀로 합친다. 계수는 auto_model.json
  - 오를 확률이 50%에서 10.9%p 넘게 벗어난 것만, 하루 최대 5개 → 방향 적중 2018~23년 57.5%, 2024~26년 62.4%
    (날짜별 평균 58%, 59%). 조건에 맞는 날은 4~5일에 하루쯤이다. 모든 종목을 다 예측하면 51~52%
  - 아침 시가 기준 방식도 57%였지만 10시 가격으로는 52%로 떨어지고, GitHub 아침 수집이 10시쯤 돌아서 쓰지 않는다
  - 주의: 지금 살아남은 종목으로 검증해서 '오름' 쪽은 실제보다 조금 좋게 나왔을 수 있다
"""
import datetime as dt
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import FinanceDataReader as fdr
import numpy as np
import pandas as pd

import closes

ROOT = Path(__file__).parent
GAME = ROOT / "data" / "game.json"
KST = dt.timezone(dt.timedelta(hours=9))
MAX_PER_DAY = 5


def asof(s, day):
    """day 이전(그날 빼고) 마지막 값."""
    return float(s[s.index < day].iloc[-1])


def features(codes, sector, today):
    def one(c):
        try:
            d = closes.regular(c, days=460)[0]
            d = d[(d.index <= today) & (d.Volume > 0)]
            return c, (d if len(d) >= 130 else None)
        except Exception:
            return c, None

    def us(s):
        d, tz = closes.regular(s, days=60)
        return s, d.Close[[closes.finished(x, tz) for x in d.index]] if s != "KRW=X" else d.Close
    with ThreadPoolExecutor(6) as ex:
        D = {c: d for c, d in ex.map(one, codes) if d is not None}
        U = dict(ex.map(us, ["US500", "^VIX", "KRW=X"]))
    if len(D) < len(codes) * 0.8:
        raise RuntimeError(f"시세를 {len(D)}/{len(codes)}개만 받음")
    ks = fdr.DataReader("KS11", (today - pd.Timedelta(days=460)).strftime("%Y-%m-%d"))["Close"].dropna()
    ks = ks[ks.index <= today]
    last = ks.index[-1]
    if last != today:
        return None, None                                 # 쉬는 날
    D = {c: d for c, d in D.items() if d.index[-1] == last}
    m = {f"m{n}": (ks.iloc[-1] / ks.iloc[-1 - n] - 1) * 100 for n in (1, 5, 20)}
    m["m200"] = (ks.iloc[-1] / ks.tail(200).mean() - 1) * 100
    m["brd"] = float(np.mean([d.Close.iloc[-1] > d.Close.tail(20).mean() for d in D.values()]))
    wk = last - pd.Timedelta(days=7)
    m["vix"] = asof(U["^VIX"], last)
    m["us0"] = (asof(U["US500"], last) / asof(U["US500"], wk) - 1) * 100
    m["fx5"] = (asof(U["KRW=X"], last) / asof(U["KRW=X"], wk) - 1) * 100
    r5 = {c: (d.Close.iloc[-1] / d.Close.iloc[-6] - 1) * 100 for c, d in D.items()}
    rows = {}
    for c, d in D.items():
        k, r = d.Close, d.Close.pct_change() * 100
        p = k.iloc[-1]
        x = {f"r{n}": (p / k.iloc[-1 - n] - 1) * 100 for n in (1, 5, 20, 60)}
        x["d20"] = (p / k.tail(20).mean() - 1) * 100
        x["d200"] = (p / k.tail(200).mean() - 1) * 100
        x["hi60"], x["lo60"] = (p / k.tail(60).max() - 1) * 100, (p / k.tail(60).min() - 1) * 100
        x["vol"] = r.tail(20).std()
        x["vr"] = x["vol"] / r.tail(120).std()
        x["volr"] = np.log(d.Volume.iloc[-1] / d.Volume.tail(20).mean())
        h, lo = d.High.iloc[-1], d.Low.iloc[-1]
        x["clv"] = (2 * p - h - lo) / (h - lo) if h > lo else 0
        same = [r5[o] for o in D if o != c and sector.get(o, -1) == sector.get(c, -1)]
        x["s5"] = float(np.mean(same)) if same else 0
        rows[c] = {**x, **m}
    return pd.DataFrame(rows).T, {c: float(d.Close.iloc[-1]) for c, d in D.items()}


def predict(X):
    M = json.loads((ROOT / "auto_model.json").read_text(encoding="utf-8"))
    Z = pd.DataFrame({f: ((X[f].clip(*M["clip"][f]) - M["mean"][f]) / M["std"][f]).fillna(0) for f in M["features"]})
    s = M["intercept"] + sum(Z[f] * M["coef"][f] for f in M["features"])
    for f, g in (("r5", "r5n"), ("m5", "m5n")):
        s = s + np.minimum(Z[f], 0) ** 2 * M["coef"][g]
    s = s + np.maximum(Z["vix"], 0) ** 2 * M["coef"]["vixp"]
    return 1 / (1 + np.exp(-s)), M["threshold"]


def run(save=False, date=None):
    now = dt.datetime.now(KST)
    today = pd.Timestamp(date or now.date())
    day = today.strftime("%Y-%m-%d")
    g = json.loads(GAME.read_text(encoding="utf-8"))
    if save and g.get("auto_last") == day:
        return None
    if not date and now.time() < dt.time(15, 45):
        print("확신 예측: 정규장이 끝난 뒤에 계산해요")
        return None
    latest = json.loads((ROOT / "data" / "latest.json").read_text(encoding="utf-8"))
    names = {s["ticker"]: s["name"] for s in latest["stocks"] if s.get("market") == "KR"}
    sector = {c: i for i, s in enumerate(latest["sectors"]) for c in s["tickers"]}
    X, price = features(list(names), sector, today)
    if X is None:
        print(f"확신 예측: {day}은 장이 열리지 않은 날이라 건너뜀")
        return None
    p, th = predict(X)
    p = p.astype(float)
    order = (p - .5).abs().sort_values(ascending=False)
    pick = [c for c in order.index if order[c] >= th][:MAX_PER_DAY]
    print(f"확신 예측 {day}: {len(p)}종목 계산, 문턱 ±{th * 100:.1f}%p 넘은 것 {(order >= th).sum()}개")
    out = [{"made_at": now.isoformat(timespec="minutes"), "round": 0, "group": "확신", "ticker": c, "name": names[c],
            "direction": "오름" if p[c] > .5 else "내림", "prob_up": round(p[c] * 100, 1), "ref_date": day, "ref_price": price[c],
            "nth_close": 4, "target_date": None, "price": None, "ret": None, "hit": None} for c in pick]
    for q in out:
        print(f"  {q['name']} {q['direction']} (오름 {q['prob_up']}%) 기준 {q['ref_price']:,.0f}")
    if save:
        g["auto_last"] = day
        g["picks"] += out
        GAME.write_text(json.dumps(g, ensure_ascii=False, indent=1), encoding="utf-8")
    return p, X


if __name__ == "__main__":
    a = sys.argv
    run("--save" in a, a[a.index("--date") + 1] if "--date" in a else None)
