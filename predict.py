"""한 종목의 '3거래일 뒤 오를 확률'을 판단하는 데 쓸 자료를 한 번에 모은다 (조회만, 주문 없음).

    python predict.py 009150          # 삼성전기
    python predict.py 009150 --json   # 기계가 읽을 JSON
    python predict.py 005930 --div 3  # 3거래일 안에 배당락일이 있으면 예상 배당률(%)
    python predict.py US500           # S&P 500

모으는 것
  1. 오늘 캔들·거래량, 시장(코스피/나스닥) 대비
  2. 보조지표: 이평선, RSI, MACD, CCI, 스토캐스틱, OBV, MFI
  3. 그 종목 과거(2014~) 기록: 오늘과 같은 상황 뒤 3거래일 동안 오른 비율
     - 표본이 적으면 믿기 어려워서 기본 확률 쪽으로 당겨서(보정) 보여 준다
  4. 섹터: 같은 섹터 종목·반도체 대형주의 오늘/5일/20일, 최근 60일 상관계수
  5. 수급(data/flows.json): 외국인·기관·개인 최근 5일 (장중에 받은 날은 잠정치라고 표시)
  6. 연말 같은 계절: 같은 날짜 구간의 과거 결과

  7. 밤사이 미국장: 기준 종가 뒤에 열린 미국장(S&P500·반도체지수)과, 이 종목이 평소 거기에 반응한 정도

마지막 '기계 계산 확률' (2026-12-24에 다시 만듦. 국내 75종목, 2018~2026년을 '그때까지의 자료만으로' 채점한 결과)
  - 예전 방법(위 3번 조건들의 가중 평균)은 기본 확률만 말하는 것보다 못했다 → 3번은 이제 참고로만 보여 준다
  - 국내: 밤사이 미국장 + 최근 5일 등락(급락 뒤 반등) 로지스틱. 방향 적중 54.1% (기본만 51.5%, 예전 방법 51.0%)
    밤사이 미국장을 모를 때(장중·저녁)는 52.1%라서 거의 동전 던지기다
  - 이 확률은 '기준 종가 대비'다. 다음 날 시가에 사면 밤사이 몫은 이미 가격에 들어가서 이점이 없다
  - 미국 종목·지수: 그 종목의 기본 확률 (3번은 15%만 반영). 종목마다 따로 검증한 값은 아니다
국내 종가는 15:30 정규장 기준 (closes.py). 네이버 일봉은 2026년 9월쯤부터 야간 거래 가격이 섞인다.
"""
import json
import math
import sys
import warnings
from pathlib import Path

import FinanceDataReader as fdr
import numpy as np
import pandas as pd

import closes

warnings.filterwarnings("ignore")
ROOT = Path(__file__).parent
DATA = ROOT / "data"
K = 30          # 표본 보정 세기: 표본이 K개면 실제 비율과 기본 확률을 반반 섞는다
# 로지스틱 계수 (2014-06~2026-12, 국내 75종목으로 학습)
MODEL = {"night": {"c": -0.0882, "G": 0.7904, "r1": -0.0136, "r5": -0.0213, "r5n": 0.0366, "d20": 0.0006},
         "plain": {"c": -0.0793, "r1": -0.0015, "r5": -0.0226, "r5n": 0.0354, "d20": 0.0017}}


def load(p, d=None):
    try:
        return json.loads(Path(p).read_text(encoding="utf-8"))
    except Exception:
        return d


def indicators(df):
    o, h, l, c, v = df.Open, df.High, df.Low, df.Close, df.Volume
    d = c.diff()
    up = d.clip(lower=0).ewm(alpha=1 / 14, adjust=False).mean()
    dn = (-d.clip(upper=0)).ewm(alpha=1 / 14, adjust=False).mean()
    x = pd.DataFrame(index=df.index)
    x["rsi"] = 100 - 100 / (1 + up / dn)
    x["macd"] = c.ewm(span=12, adjust=False).mean() - c.ewm(span=26, adjust=False).mean()
    x["sig"] = x.macd.ewm(span=9, adjust=False).mean()
    tp = (h + l + c) / 3
    x["cci"] = (tp - tp.rolling(20).mean()) / (0.015 * tp.rolling(20).apply(lambda a: np.mean(np.abs(a - a.mean())), raw=True))
    rmf = tp * v
    x["mfi"] = 100 - 100 / (1 + rmf.where(tp > tp.shift(), 0).rolling(14).sum() / rmf.where(tp < tp.shift(), 0).rolling(14).sum())
    x["k"] = ((c - l.rolling(14).min()) / (h.rolling(14).max() - l.rolling(14).min()) * 100).rolling(3).mean()
    x["d"] = x.k.rolling(3).mean()
    x["obv"] = (np.sign(c.diff()).fillna(0) * v).cumsum()
    x["obv20"] = x.obv.rolling(20).mean()
    for n in (5, 20, 60):
        x[f"ma{n}"] = c.rolling(n).mean()
    x["chg"] = c.pct_change() * 100
    x["shadow"] = (h - np.maximum(o, c)) / c * 100          # 윗꼬리 (%)
    x["volr"] = v / v.shift(1).rolling(20).mean()              # 거래량 / 직전 20일 평균
    x["top10"] = c.shift(1).rolling(10).max()                  # 직전 10일 최고 종가
    x["dd60"] = (c / c.rolling(60).max() - 1) * 100            # 60일 고점 대비
    x["fwd3"] = (c.shift(-3) / c - 1) * 100                    # 3거래일 뒤 수익률 (채점용)
    return x


def overnight(c):
    """기준 종가 뒤에 끝난 미국장 등락과, 이 종목이 최근 250일 동안 거기에 반응한 정도 → 예상 반응(%).
    아직 끝난 미국장이 없으면 None."""
    us = {}
    for k in ("US500", "SOX"):
        df, tz = closes.regular(k, days=500)
        us[k] = df.Close[[closes.finished(d, tz) for d in df.index]]
    days = c.index[-300:]
    if us["US500"].index[-1] < days[-1]:
        return None
    after = list(days[1:]) + [days[-1] + pd.Timedelta(days=30)]     # 다음 국내 거래일 (마지막은 지금까지)

    def asof(s, t):
        return s.values[np.searchsorted(s.index.values, pd.DatetimeIndex(t).values, side="left") - 1]
    x = pd.DataFrame({k: (asof(s, after) / asof(s, days) - 1) * 100 for k, s in us.items()}, index=days)
    y = (c.pct_change().shift(-1) * 100).reindex(days).clip(-12, 12)
    h = pd.concat([x, y.rename("y")], axis=1).dropna().tail(250)
    if len(h) < 150:
        return None
    v = h.cov()
    A = np.array([[v.US500.US500 + .05, v.US500.SOX], [v.US500.SOX, v.SOX.SOX + .2]])
    b = np.linalg.solve(A, [v.US500.y, v.SOX.y])
    t = x.iloc[-1]
    return {"sp500": round(float(t.US500), 2), "sox": round(float(t.SOX), 2),
            "date": us["US500"].index[-1].strftime("%Y-%m-%d"), "expect": round(float(b @ t.values), 2)}


def model_prob(r1, r5, d20, vol, night):
    lim = lambda v, m=4: max(-m, min(m, v))
    f = {"c": 1, "r1": lim(r1 / 3), "r5": lim(r5 / 6), "r5n": min(lim(r5 / 6), 0) ** 2, "d20": lim(d20 / 7)}
    if night:
        f["G"] = lim(night["expect"] / vol, 2)
    w = MODEL["night" if night else "plain"]
    return 100 / (1 + math.exp(-sum(w[k] * f[k] for k in w)))


def div_adjust(p, div, vol):
    """배당락일이 3거래일 안에 있을 때. 연말 배당락일 16년(30종목, 366건): 등락 = -1.04 x 배당률 + 1.06 (평소 +0.1)."""
    from statistics import NormalDist
    n = NormalDist()
    drag = max(0, 1.04 * div - 0.96)
    return n.cdf(n.inv_cdf(p / 100) - drag / (vol * math.sqrt(3))) * 100, drag


def main(argv):
    code = argv[0]
    div = float(argv[argv.index("--div") + 1]) if "--div" in argv else None
    as_json = "--json" in argv
    latest = load(DATA / "latest.json", {}) or {}
    flows = load(DATA / "flows.json", {}) or {}
    by = {s["ticker"]: s for s in latest.get("stocks", [])}
    me = by.get(code, {"name": code, "market": "KR" if code.isdigit() else "US"})
    kr = me.get("market", "KR") == "KR"
    idx_code = "KS11" if kr else "IXIC"

    df = fdr.DataReader(code, "2014-01-01")[["Open", "High", "Low", "Close", "Volume"]]
    df = df[df.Volume > 0]
    df, regular_ok = closes.patch(df, code)
    x = indicators(df)
    c = df.Close
    idx = fdr.DataReader(idx_code, "2014-01-01")["Close"]
    if not kr:
        idx = closes.patch(fdr.DataReader(idx_code, "2014-01-01").dropna(), idx_code)[0]["Close"]
    idx = idx.reindex(c.index).ffill()
    x["idxchg"] = idx.pct_change() * 100
    x["rel5"] = (c / c.shift(5) - 1) * 100 - (idx / idx.shift(5) - 1) * 100
    t = x.iloc[-1]
    base_p = float((x.fwd3.dropna() > 0).mean() * 100)

    out = {"code": code, "name": me.get("name", code), "date": df.index[-1].strftime("%Y-%m-%d"),
           "close": float(c.iloc[-1]), "regular_close": regular_ok, "base": round(base_p, 1), "n_days": int(x.fwd3.notna().sum())}

    # 1·2. 오늘 상태
    out["today"] = {
        "chg": round(t.chg, 2), "market_chg": round(t.idxchg, 2), "shadow": round(t.shadow, 1),
        "vol_ratio": round(t.volr, 2), "rel5": round(t.rel5, 1), "dd60": round(t.dd60, 1),
        "ma5": round(t.ma5), "ma20": round(t.ma20), "ma60": round(t.ma60),
        "rsi": round(t.rsi, 1), "macd_above": bool(t.macd > t.sig), "cci": round(t.cci),
        "stoch": [round(t.k, 1), round(t.d, 1)], "obv_above20": bool(t.obv > t.obv20), "mfi": round(t.mfi),
    }

    # 3. 과거 기록 (오늘 상황에 해당하는 조건만 계산)
    conds = []

    def add(name, mask, applies):
        if not applies:
            return
        r = x.fwd3[mask & x.fwd3.notna()]
        n = len(r)
        if n < 5:
            return
        p = float((r > 0).mean() * 100)
        conds.append({"name": name, "n": n, "p": round(p, 1), "adj": round((p * n + base_p * K) / (n + K), 1),
                      "mean": round(float(r.mean()), 2)})

    cl = c.iloc[-1]
    rsi_band = (max(0, round(t.rsi) - 7), min(100, round(t.rsi) + 7))
    add("오늘과 지표 상태 비슷 (20·60일선 위치, MACD, RSI 범위)",
        ((c > x.ma20) == (cl > t.ma20)) & ((c > x.ma60) == (cl > t.ma60)) & ((x.macd > x.sig) == (t.macd > t.sig))
        & x.rsi.between(*rsi_band), True)
    add("이평선 배열 같음 (5·20·60일선 순서)",
        ((c > x.ma5) == (cl > t.ma5)) & ((x.ma5 > x.ma20) == (t.ma5 > t.ma20)) & ((c > x.ma60) == (cl > t.ma60)), True)
    add("가짜 돌파 (10일 최고가를 넘었다가 아래로 마감, 윗꼬리 3%↑)",
        (df.High >= x.top10) & (c < x.top10) & (x.shadow >= 3),
        df.High.iloc[-1] >= t.top10 and cl < t.top10 and t.shadow >= 3)
    add("긴 윗꼬리 (4%↑) & 20일선 위", (x.shadow >= 4) & (c > x.ma20), t.shadow >= 4 and cl > t.ma20)
    add("시장 오른 날 혼자 하락", (x.chg < 0) & (x.idxchg > 0), t.chg < 0 and t.idxchg > 0)
    add("시장 내린 날 혼자 상승", (x.chg > 0) & (x.idxchg < 0), t.chg > 0 and t.idxchg < 0)
    add("최근 5일 시장보다 3%p↑ 강함", x.rel5 > 3, t.rel5 > 3)
    add("최근 5일 시장보다 3%p↓ 약함", x.rel5 < -3, t.rel5 < -3)
    add("60일 고점 대비 -30%↓", x.dd60 < -30, t.dd60 < -30)
    add("RSI 70↑ 과열", x.rsi >= 70, t.rsi >= 70)
    add("RSI 30↓ 과매도", x.rsi <= 30, t.rsi <= 30)
    add("거래량 평소 2배↑", x.volr >= 2, t.volr >= 2)
    add("하루 -5%↓ 급락", x.chg <= -5, t.chg <= -5)
    add("하루 +5%↑ 급등", x.chg >= 5, t.chg >= 5)
    md = df.index[-1]
    doy = df.index.dayofyear
    add(f"같은 계절 ({md.month}/{md.day} 앞뒤 3일)", pd.Series((abs(doy - md.dayofyear) <= 3), index=df.index), True)
    out["history"] = conds

    # 4. 섹터·같이 움직이는 종목
    sec = next((s for s in latest.get("sectors", []) if code in s["tickers"]), None)
    peers = [p for p in (sec["tickers"] if sec else []) if p != code and by.get(p, {}).get("market") == me.get("market")]
    big = ["005930", "000660"] if kr else []
    rel = {}
    ret = c.pct_change()
    for p in dict.fromkeys(peers + big):
        if p == code:
            continue
        try:
            pc = closes.patch(fdr.DataReader(p, (df.index[-1] - pd.Timedelta(days=200)).strftime("%Y-%m-%d")).dropna(), p)[0]["Close"]
        except Exception:
            continue
        pr = pc.pct_change().reindex(ret.index)
        rel[p] = {"name": by.get(p, {}).get("name", p),
                  "chg": round(float(pc.pct_change().iloc[-1] * 100), 1),
                  "chg5": round(float((pc.iloc[-1] / pc.iloc[-6] - 1) * 100), 1),
                  "chg20": round(float((pc.iloc[-1] / pc.iloc[-21] - 1) * 100), 1),
                  "corr60": round(float(ret.tail(60).corr(pr.tail(60))), 2)}
    out["sector"] = {"name": sec["name"] if sec else None, "peers": rel}

    # 5. 수급 (토스, 집 PC에서 받은 것)
    f = (flows.get("stocks") or {}).get(code)
    if f:
        got = flows.get("collected_at", "")
        last = f["days"][0]["date"] if f.get("days") else None
        provisional = bool(last and got[:10] == last and got[11:13] < "18")
        out["flows"] = {"collected_at": got, "provisional_last_day": provisional,
                        "days": f["days"][:5], "signals": [s["text"] for s in f.get("signals", [])],
                        "외국인": f.get("외국인"), "기관": f.get("기관")}

    # 6. 기계 계산 확률 (맨 위 설명 참고)
    old = base_p
    if conds:
        w = np.array([np.sqrt(cnd["n"]) for cnd in conds])
        old = float((w * np.array([cnd["adj"] for cnd in conds])).sum() / w.sum())
    vol = float(c.pct_change().tail(20).std() * 100)
    if kr:
        try:
            out["night"] = overnight(c)
        except Exception as e:
            out["night"], out["night_error"] = None, type(e).__name__
        p = model_prob(t.chg, (c.iloc[-1] / c.iloc[-6] - 1) * 100, (c.iloc[-1] / t.ma20 - 1) * 100, vol, out["night"])
    else:
        p = base_p + 0.15 * (old - base_p)
    if div:
        out["before_div"] = round(p, 1)
        p, drag = div_adjust(p, div, vol)
        out["div"] = {"yield": div, "drag": round(drag, 2)}
    out["machine_prob"] = round(p, 1)

    if as_json:
        print(json.dumps(out, ensure_ascii=False, indent=1, default=float))
        return
    T = out["today"]
    print(f"■ {out['name']} ({code}) {out['date']} 종가 {out['close']:,.0f}  오늘 {T['chg']:+.2f}% (시장 {T['market_chg']:+.2f}%)")
    if not out["regular_close"]:
        print("  ⚠ 정규장 종가를 못 받아서 야간 거래 가격이 섞였을 수 있어요")
    print(f"  윗꼬리 {T['shadow']}% · 거래량 평소 x{T['vol_ratio']} · 5일 시장대비 {T['rel5']:+.1f}%p · 60일 고점대비 {T['dd60']}%")
    print(f"  이평 5/20/60: {T['ma5']:,} / {T['ma20']:,} / {T['ma60']:,} · RSI {T['rsi']} · MACD {'신호선 위' if T['macd_above'] else '신호선 아래'} · "
          f"CCI {T['cci']} · 스토캐스틱 {T['stoch'][0]}/{T['stoch'][1]} · OBV {'20일평균 위' if T['obv_above20'] else '20일평균 아래'} · MFI {T['mfi']}")
    print(f"■ 과거 기록 ({out['n_days']}거래일, 기본 확률 {out['base']}%) — 3거래일 뒤 오른 비율 (참고용: 검증해 보니 예측력이 거의 없음)")
    for cnd in conds:
        print(f"  {cnd['name']:52s} n={cnd['n']:4d}  실제 {cnd['p']:5.1f}%  보정 {cnd['adj']:5.1f}%  평균 {cnd['mean']:+.2f}%")
    S = out["sector"]
    print(f"■ 섹터: {S['name']}")
    for p, r in S["peers"].items():
        print(f"  {r['name']:10s} 오늘 {r['chg']:+.1f}% 5일 {r['chg5']:+.1f}% 20일 {r['chg20']:+.1f}% · 최근60일 상관 {r['corr60']}")
    if "flows" in out:
        F = out["flows"]
        print(f"■ 수급 (토스, {F['collected_at']} 받음{' · 마지막 날은 장중 잠정치' if F['provisional_last_day'] else ''})")
        for d in F["days"]:
            print(f"  {d['date']} 외국인 {d['외국인']:+,} 기관 {d['기관']:+,} 개인 {d['개인'] if d['개인'] is None else format(d['개인'], '+,')}")
        print("  신호:", ", ".join(F["signals"]) or "없음")
    if kr:
        N = out["night"]
        print(f"■ 밤사이 미국장 ({N['date']}까지): S&P500 {N['sp500']:+.2f}% · 반도체지수 {N['sox']:+.2f}% → 이 종목 예상 반응 {N['expect']:+.2f}%" if N else
              "■ 밤사이 미국장: " + ("자료를 못 받음 " + out["night_error"] if "night_error" in out else "기준 종가 뒤에 끝난 미국장이 아직 없음") + " → 적중률이 동전 던지기에 가까움")
    if "div" in out:
        print(f"■ 배당락: 배당률 {out['div']['yield']}% → 약 {out['div']['drag']}% 끌어내림 (반영 전 {out['before_div']}%)")
    print(f"■ 기계 계산 확률: {out['machine_prob']}% (기준 종가 대비)  ← 뉴스·수급으로 ±3%p 안에서만 조정")


if __name__ == "__main__":
    main(sys.argv[1:] or ["009150"])
