"""확신 예측: 장이 끝난 뒤 섹터별 170종목(pool.py)을 계산해서 확신이 큰 것만 골라 data/game.json에 적는다.

    python auto.py                     # 계산해 보여 주기만
    python auto.py --date 2026-12-23   # 그날 종가 기준으로 다시 계산해 보기
    python auto.py --save              # 기록까지 (collect.py가 평일 18시 수집 때 자동으로 부른다)
    python auto.py --us --save         # 미국 섹터 한 달 예측 (07시 수집 때, 지난 예측이 다 끝났을 때만)

국내 방법 (2026-12-24 검증, 170종목 2014~2026년, '그때까지의 자료만으로' 채점)
  - 기준: 그날 15:30 정규장 종가 → 3거래일 뒤 정규장 종가. 재료(최근 등락, 이평선 거리, 변동폭, 거래량, 코스피,
    섹터, 환율, VIX)를 로지스틱 회귀로 합친다. 계수는 auto_model.json
  - 오를 확률이 50%에서 12.3%p 넘게 벗어난 것 중 섹터마다 가장 확실한 1개, 하루 최대 10개
    → 방향 적중 2018~23년 58.2%, 2024~26년 64.2% (날짜별 평균 60.5%, 59.7%). 3일에 하루쯤 나온다
    모든 종목을 다 예측하면 52% 안팎이라 고르는 것이 핵심이다
  - 75종목으로만 만든 계산을 한 번도 안 쓴 종목 68개에 써도 58.4%, 63.3%였다 (종목을 넓혀도 되는 근거)
  - 주의: 지금 살아남은 종목으로 검증해서 '오름' 쪽은 실제보다 조금 좋게 나왔을 수 있다

미국 (2026-12-24 검증)
  - 개별 종목 138개: 같은 방법으로 3일 52.4~52.7%, '무조건 오름' 52.5~53.1%보다 못해서 예측하지 않는다
  - 섹터 ETF·지수: 계산이 '무조건 오름'을 못 이긴다. 대신 20거래일로 길게 보면 오른 때가 약 60%라서
    ETF별 과거 비율을 확률로 적는다. 실력이 아니라 시장이 원래 오르는 힘이라 전체 성적에는 섞지 않는다
"""
import datetime as dt
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

import closes
from pool import POOL

ROOT = Path(__file__).parent
GAME = ROOT / "data" / "game.json"
KST = dt.timezone(dt.timedelta(hours=9))
MAX_PER_DAY = 10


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
    ks = closes.regular("KS11", days=460)[0].Close        # FinanceDataReader 코스피는 하루 늦거나 장중 값에 멈출 때가 있다
    ks = ks[ks.index <= today]
    last = ks.index[-1]
    if last != today:
        return None, None                                 # 쉬는 날
    D = {c: d for c, d in D.items() if d.index[-1] == last}
    if len(D) < len(codes) * 0.8:
        raise RuntimeError(f"그날 시세가 있는 종목이 {len(D)}/{len(codes)}개뿐")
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
    names = {c: n for _, st in POOL for n, c in st}
    sector = {c: k for k, st in POOL for _, c in st}
    X, price = features(list(names), sector, today)
    if X is None:
        print(f"확신 예측: {day}은 장이 열리지 않은 날이라 건너뜀")
        return None
    p, th = predict(X)
    p = p.astype(float)
    order = (p - .5).abs().sort_values(ascending=False)
    pick, used = [], set()
    for c in order.index:                                 # 섹터마다 가장 확실한 1개
        if order[c] >= th and sector[c] not in used and len(pick) < MAX_PER_DAY:
            pick.append(c)
            used.add(sector[c])
    print(f"확신 예측 {day}: {len(p)}종목 계산, 문턱 ±{th * 100:.1f}%p 넘은 것 {(order >= th).sum()}개")
    out = [{"made_at": now.isoformat(timespec="minutes"), "round": 0, "group": "확신", "sector": sector[c], "ticker": c, "name": names[c],
            "direction": "오름" if p[c] > .5 else "내림", "prob_up": round(p[c] * 100, 1), "ref_date": day, "ref_price": price[c],
            "nth_close": 4, "target_date": None, "price": None, "ret": None, "hit": None} for c in pick]
    for q in out:
        print(f"  [{q['sector']}] {q['name']} {q['direction']} (오름 {q['prob_up']}%) 기준 {q['ref_price']:,.0f}")
    if save:
        g["auto_last"] = day
        g["picks"] += out
        GAME.write_text(json.dumps(g, ensure_ascii=False, indent=1), encoding="utf-8")
    return p, X


def run_us(save=False):
    """미국 섹터 ETF·지수의 한 달(20거래일) 예측. 앞서 적은 것이 모두 채점된 뒤에만 새로 적는다."""
    g = json.loads(GAME.read_text(encoding="utf-8"))
    if any(p.get("group") == "미국섹터" and p.get("hit") is None for p in g["picks"]):
        return None
    base = json.loads((ROOT / "auto_model.json").read_text(encoding="utf-8"))["us_month"]
    out = []
    for t, b in base.items():
        d, tz = closes.regular(t, days=20)
        d = d[[closes.finished(x, tz) for x in d.index]]
        out.append({"made_at": dt.datetime.now(KST).isoformat(timespec="minutes"), "round": 0, "group": "미국섹터", "ticker": t, "name": b["name"],
                    "direction": "오름" if b["up20"] > 50 else "내림", "prob_up": b["up20"], "ref_date": d.index[-1].strftime("%Y-%m-%d"),
                    "ref_price": round(float(d.Close.iloc[-1]), 2), "nth_close": 21, "target_date": None, "price": None, "ret": None, "hit": None})
    if len({p["ref_date"] for p in out}) != 1:
        raise RuntimeError("미국 종가 날짜가 서로 달라서 다음에 다시")
    for q in out:
        print(f"  {q['name']} {q['direction']} (오름 {q['prob_up']}%) 기준 {q['ref_price']} ({q['ref_date']})")
    if save:
        g["picks"] += out
        GAME.write_text(json.dumps(g, ensure_ascii=False, indent=1), encoding="utf-8")
    return out


if __name__ == "__main__":
    a = sys.argv
    if "--us" in a:
        run_us("--save" in a)
    else:
        run("--save" in a, a[a.index("--date") + 1] if "--date" in a else None)
