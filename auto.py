"""확신 예측: 장이 끝난 뒤 섹터별 170종목(pool.py)을 계산해서 확신이 큰 것만 골라 data/game.json에 적는다.

    python auto.py                     # 계산해 보여 주기만
    python auto.py --date 2026-12-23   # 그날 종가 기준으로 다시 계산해 보기
    python auto.py --save              # 기록까지 (collect.py가 평일 18시 수집 때 자동으로 부른다)
    python auto.py --us --save         # 미국 섹터 한 달 예측 (07시 수집 때, 지난 예측이 다 끝났을 때만)

국내 방법 (2026-12-29 검증, 170종목 2014~2026년, '그때까지의 자료만으로' 채점)
  - 기준: 그날 15:30 정규장 종가 → 1~5거래일(일주일) 뒤 정규장 종가를 하루씩. 재료(최근 등락, 이평선 거리, 변동폭, 거래량, 코스피,
    섹터, 환율, VIX)를 날짜별 로지스틱 회귀로 합친다. 계수는 auto_model.json
  - 1·2·3일 중 하나라도 오를 확률이 50%에서 문턱(9.5 / 10.9 / 12.2%p)을 넘으면 후보. 섹터마다 가장 확실한 1개,
    하루 최대 10개를 골라 그 종목의 1~5일 예측을 모두 적는다 (문턱을 넘은 날에는 star)
    → 방향 적중 2018~23년 1일 56.4%, 2일 56.1%, 3일 56.5% / 2024~26년 58.3%, 58.4%, 59.7%. 10일에 7일쯤 나온다
    4일 57.6%, 5일 56.4% / 58.4%, 59.2% (고르는 기준에 4·5일을 넣어도 나아지지 않아 1~3일로만 고른다)
    문턱을 넘은 것(star)만 보면 1일 56.6/58.6%, 2일 57.4/58.2%, 3일 58.0/64.2%
  - 말하는 확률(60~67%)은 실제 적중보다 3~10%p 높게 나오는 편이다
  - 12/24~12/28 기록은 3일 예측만 하던 때의 것 (문턱 12.2%p)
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
FIXED = ["009150", "000660", "005930"]        # 삼성전기, SK하이닉스, 삼성전자 (S&P 500은 run_spx). 화면 맨 위 4칸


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


def predict(X, h=3):
    """h거래일 뒤 오를 확률과 문턱."""
    M = json.loads((ROOT / "auto_model.json").read_text(encoding="utf-8"))
    Z = pd.DataFrame({f: ((X[f].clip(*M["clip"][f]) - M["mean"][f]) / M["std"][f]).fillna(0) for f in M["features"]})
    H = M["horizons"][str(h)]
    s = H["intercept"] + sum(Z[f] * H["coef"][f] for f in M["features"])
    for f, g in (("r5", "r5n"), ("m5", "m5n")):
        s = s + np.minimum(Z[f], 0) ** 2 * H["coef"][g]
    s = s + np.maximum(Z["vix"], 0) ** 2 * H["coef"]["vixp"]
    return 1 / (1 + np.exp(-s)), H["threshold"]


def recommend(P, X, sector, skip=()):
    """섹터마다 오를 확률(1~5일 평균)이 가장 높은 종목 1개. 18개 섹터를 모두 본다. 56% 이상은 추천(star).
    1등도 50%가 안 되는 섹터는 none에 이름만 남긴다 (오를 종목이 안 보이는 섹터).

    2026-12-29 검증 (170종목, '그때까지의 자료만으로'): 섹터 1등이면서 56% 이상이면 1~5일 뒤 오른 비율
    2018~23년 54.2/53.7/54.3/55.5/55.2%, 2024~26년 54.2/55.9/57.2/56.3/56.5% (아무 종목은 48~49%). 날짜마다 따로 평균하면 5일 뒤 53%.
    5일 새 20% 넘게 떨어졌거나 섹터보다 20%p 넘게 더 떨어진 종목은 뺀다: 회사 사정(자금난, 대주주 매도 등)인 경우가 많고
    과거에도 되오름이 뚜렷하지 않았다 (2018~23년 약 50%). 빼도 전체 성적은 그대로거나 조금 낫다.
    그냥 섹터 1등이면 50~52%, 52~56%인 약한 후보만 따로 세면 49~52%라 동전과 같다. 56% 이상은 2024년 뒤 10일에 4일꼴로 나온다.
    """
    avg = pd.DataFrame({h: p.astype(float) for h, (p, _) in P.items()}).mean(axis=1).sort_values(ascending=False)
    out, none, used = [], [], set()
    for c in avg.index:
        r5, s5, d20 = (float(X.loc[c, k]) for k in ("r5", "s5", "d20"))
        if c in skip or sector[c] in used or r5 <= -20 or r5 - s5 <= -20:
            continue
        used.add(sector[c])
        if avg[c] < .5:
            none.append((c, round(float(avg[c]) * 100, 1)))
            continue
        why = f"최근 5일 {r5:+.1f}% (같은 섹터 {s5:+.1f}%), 20일 평균보다 {d20:+.1f}%"
        out.append((c, bool(avg[c] >= .56), why))
    return out, none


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
    P = {h: predict(X, h) for h in (1, 2, 3, 4, 5)}
    sure = pd.DataFrame({h: (p.astype(float) - .5).abs() / th for h, (p, th) in P.items()})      # 1을 넘으면 문턱을 넘은 것
    order = sure[[1, 2, 3]].max(axis=1).sort_values(ascending=False)
    pick, used = [], set()
    for c in order.index:                                 # 섹터마다 가장 확실한 1개
        if order[c] >= 1 and sector[c] not in used and len(pick) < MAX_PER_DAY:
            pick.append(c)
            used.add(sector[c])
    print(f"확신 예측 {day}: {len(X)}종목 계산, 문턱 넘은 종목 {(order >= 1).sum()}개, 고른 것 {len(pick)}개")
    out = []
    for c in pick:
        for h, (p, th) in P.items():
            out.append({"made_at": now.isoformat(timespec="minutes"), "round": 0, "group": "확신", "sector": sector[c], "ticker": c, "name": names[c],
                        "h": h, "star": bool(sure.loc[c, h] >= 1), "direction": "오름" if p[c] > .5 else "내림", "prob_up": round(float(p[c]) * 100, 1),
                        "ref_date": day, "ref_price": price[c], "nth_close": h + 1, "target_date": None, "price": None, "ret": None, "hit": None})
    for c in FIXED:                                       # 사용자가 늘 보는 종목은 확률과 상관없이 매일 적는다
        for h, (p, th) in P.items():
            if c in p.index:
                out.append({"made_at": now.isoformat(timespec="minutes"), "round": 0, "group": "고정", "sector": sector[c], "ticker": c, "name": names[c],
                            "h": h, "direction": "오름" if p[c] > .5 else "내림", "prob_up": round(float(p[c]) * 100, 1),
                            "ref_date": day, "ref_price": price[c], "nth_close": h + 1, "target_date": None, "price": None, "ret": None, "hit": None})
    reco, none = recommend(P, X, sector, FIXED)
    g["reco_none"] = {"date": day, "rows": [{"sector": sector[c], "name": names[c], "avg": a} for c, a in none]}
    for c, star, why in reco:
        for h, (p, th) in P.items():
            out.append({"made_at": now.isoformat(timespec="minutes"), "round": 0, "group": "추천", "sector": sector[c], "ticker": c, "name": names[c],
                        "h": h, "star": star, "why": why, "direction": "오름" if p[c] > .5 else "내림", "prob_up": round(float(p[c]) * 100, 1),
                        "ref_date": day, "ref_price": price[c], "nth_close": h + 1, "target_date": None, "price": None, "ret": None, "hit": None})
    for q in out:
        print(f"  [{q['sector']}] {q['name']} {q['h']}일 뒤 {q['direction']} (오름 {q['prob_up']}%){' ⭐' if q.get('star') else ''} 기준 {q['ref_price']:,.0f}")
    if save:
        g["auto_last"] = day
        g["picks"] += out
        GAME.write_text(json.dumps(g, ensure_ascii=False, indent=1), encoding="utf-8")
    return P, X


def run_spx(save=False):
    """S&P 500의 1~5거래일 예측. 확률은 2010년 뒤 그만큼 지나서 오른 비율 (개별 신호로는 이보다 잘 맞히지 못했다)."""
    g = json.loads(GAME.read_text(encoding="utf-8"))
    base = json.loads((ROOT / "auto_model.json").read_text(encoding="utf-8"))["spx"]
    d, tz = closes.regular("US500", days=20)
    d = d[[closes.finished(x, tz) for x in d.index]]
    day = d.index[-1].strftime("%Y-%m-%d")
    if any(p["ticker"] == "US500" and p["ref_date"] == day and p.get("h") == 5 for p in g["picks"]):
        return None
    out = [{"made_at": dt.datetime.now(KST).isoformat(timespec="minutes"), "round": 0, "group": "고정", "ticker": "US500", "name": "S&P 500", "h": int(h),
            "direction": "오름" if b > 50 else "내림", "prob_up": b, "ref_date": day, "ref_price": round(float(d.Close.iloc[-1]), 2), "nth_close": int(h) + 1,
            "target_date": None, "price": None, "ret": None, "hit": None} for h, b in base.items()]
    print(f"S&P 500 예측: {day} 종가 {out[0]['ref_price']} 기준 " + ", ".join(f"{q['h']}일 {q['prob_up']}%" for q in out))
    if save:
        g["picks"] += out
        GAME.write_text(json.dumps(g, ensure_ascii=False, indent=1), encoding="utf-8")
    return out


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
