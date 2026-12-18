"""한 종목의 '3거래일 뒤 오를 확률'을 판단하는 데 쓸 자료를 한 번에 모은다 (조회만, 주문 없음).

    python predict.py 009150          # 삼성전기
    python predict.py 009150 --json   # 기계가 읽을 JSON

모으는 것
  1. 오늘 캔들·거래량, 시장(코스피/나스닥) 대비
  2. 보조지표: 이평선, RSI, MACD, CCI, 스토캐스틱, OBV, MFI
  3. 그 종목 과거(2014~) 기록: 오늘과 같은 상황 뒤 3거래일 동안 오른 비율
     - 표본이 적으면 믿기 어려워서 기본 확률 쪽으로 당겨서(보정) 보여 준다
  4. 섹터: 같은 섹터 종목·반도체 대형주의 오늘/5일/20일, 최근 60일 상관계수
  5. 수급(data/flows.json): 외국인·기관·개인 최근 5일 (장중에 받은 날은 잠정치라고 표시)
  6. 연말 같은 계절: 같은 날짜 구간의 과거 결과

마지막 '기계 계산 확률'은 위 3·4·6의 보정 확률을 표본 수로 가중 평균한 값이다.
클로드코드는 여기에 뉴스·수급·업종 상황을 더해 최종 확률을 말한다 (CLAUDE.md 참고).
"""
import json
import sys
import warnings
from pathlib import Path

import FinanceDataReader as fdr
import numpy as np
import pandas as pd

warnings.filterwarnings("ignore")
ROOT = Path(__file__).parent
DATA = ROOT / "data"
K = 30          # 표본 보정 세기: 표본이 K개면 실제 비율과 기본 확률을 반반 섞는다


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


def main(argv):
    code = argv[0]
    as_json = "--json" in argv
    latest = load(DATA / "latest.json", {}) or {}
    flows = load(DATA / "flows.json", {}) or {}
    by = {s["ticker"]: s for s in latest.get("stocks", [])}
    me = by.get(code, {"name": code, "market": "KR" if code.isdigit() else "US"})
    kr = me.get("market", "KR") == "KR"
    idx_code = "KS11" if kr else "IXIC"

    df = fdr.DataReader(code, "2014-01-01")[["Open", "High", "Low", "Close", "Volume"]]
    df = df[df.Volume > 0]
    x = indicators(df)
    c = df.Close
    idx = fdr.DataReader(idx_code, "2014-01-01")["Close"].reindex(c.index).ffill()
    x["idxchg"] = idx.pct_change() * 100
    x["rel5"] = (c / c.shift(5) - 1) * 100 - (idx / idx.shift(5) - 1) * 100
    t = x.iloc[-1]
    base_p = float((x.fwd3.dropna() > 0).mean() * 100)

    out = {"code": code, "name": me.get("name", code), "date": df.index[-1].strftime("%Y-%m-%d"),
           "close": float(c.iloc[-1]), "base": round(base_p, 1), "n_days": int(x.fwd3.notna().sum())}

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
            pc = fdr.DataReader(p, (df.index[-1] - pd.Timedelta(days=200)).strftime("%Y-%m-%d"))["Close"]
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

    # 6. 기계 계산 확률: 보정 확률을 표본 수의 제곱근으로 가중 평균
    if conds:
        w = np.array([np.sqrt(cnd["n"]) for cnd in conds])
        p = np.array([cnd["adj"] for cnd in conds])
        out["machine_prob"] = round(float((w * p).sum() / w.sum()), 1)
    else:
        out["machine_prob"] = round(base_p, 1)

    if as_json:
        print(json.dumps(out, ensure_ascii=False, indent=1, default=float))
        return
    T = out["today"]
    print(f"■ {out['name']} ({code}) {out['date']} 종가 {out['close']:,.0f}  오늘 {T['chg']:+.2f}% (시장 {T['market_chg']:+.2f}%)")
    print(f"  윗꼬리 {T['shadow']}% · 거래량 평소 x{T['vol_ratio']} · 5일 시장대비 {T['rel5']:+.1f}%p · 60일 고점대비 {T['dd60']}%")
    print(f"  이평 5/20/60: {T['ma5']:,} / {T['ma20']:,} / {T['ma60']:,} · RSI {T['rsi']} · MACD {'신호선 위' if T['macd_above'] else '신호선 아래'} · "
          f"CCI {T['cci']} · 스토캐스틱 {T['stoch'][0]}/{T['stoch'][1]} · OBV {'20일평균 위' if T['obv_above20'] else '20일평균 아래'} · MFI {T['mfi']}")
    print(f"■ 과거 기록 ({out['n_days']}거래일, 기본 확률 {out['base']}%) — 3거래일 뒤 오른 비율 (보정 = 표본 적으면 기본 쪽으로)")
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
    print(f"■ 기계 계산 확률 (과거 기록 가중 평균): {out['machine_prob']}%  ← 뉴스·수급·업종을 더해 최종 판단")


if __name__ == "__main__":
    main(sys.argv[1:] or ["009150"])
