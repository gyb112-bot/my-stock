"""정규장 종가를 야후 차트에서 받는다 (조회만).

왜 필요한가: 2026년 9월쯤부터 네이버 일봉(FinanceDataReader가 쓰는 곳)의 국내 '종가'가
15:30 정규장 종가가 아니라 20:00까지 하는 넥스트레이드(야간 거래) 가격으로 들어온다.
예측·채점은 정규장 종가 기준이라 여기서 받은 값으로 바꿔 쓴다.
야후 일봉은 하루가 통째로 비거나(예: 2026-12-22 미국) 마감 직후 몇 시간 비어 있어서 최근 5일은 5분봉으로 메운다.
"""
import datetime as dt

import numpy as np
import pandas as pd
import requests

URL = "https://query2.finance.yahoo.com/v8/finance/chart/"
INDEX = {"KS11": "^KS11", "US500": "^GSPC", "IXIC": "^IXIC", "SOX": "^SOX"}
COLS = {"open": "Open", "high": "High", "low": "Low", "close": "Close", "volume": "Volume"}


def _chart(symbol, **params):
    r = requests.get(URL + symbol, params=params, headers={"User-Agent": "Mozilla/5.0"}, timeout=20)
    r.raise_for_status()
    res = r.json()["chart"]["result"][0]
    ix = pd.to_datetime(res["timestamp"], unit="s", utc=True).tz_convert(res["meta"]["exchangeTimezoneName"])
    df = pd.DataFrame(res["indicators"]["quote"][0], index=ix).rename(columns=COLS)
    return df[list(COLS.values())]


def _daily(symbol, days):
    now = dt.datetime.now(dt.timezone.utc)
    df = _chart(symbol, interval="1d", period1=int((now - dt.timedelta(days=days)).timestamp()), period2=int(now.timestamp()))
    tz = df.index.tz
    df.index = pd.to_datetime(df.index.date)
    df = df[~df.index.duplicated(keep="last")]
    today = pd.Timestamp(now.astimezone(tz).date())
    empty = [d for d in df.index if pd.isna(df.Close[d]) and finished(d, tz)]
    if empty and empty[-1] >= today - pd.Timedelta(days=7):
        try:
            m = _chart(symbol, interval="5m", range="5d").dropna(subset=["Close"])
            end = "15:30" if str(tz) == "Asia/Seoul" else "16:00"
            for d in empty:
                b = m[(m.index.date == d.date()) & (m.index.strftime("%H:%M") <= end)]
                if len(b):
                    df.loc[d] = [b.Open.iloc[0], b.High.max(), b.Low.min(), b.Close.iloc[-1], b.Volume.sum()]
        except Exception:
            pass
    return df.dropna(subset=["Close"]), tz


def finished(date, tz):
    """그 날짜 정규장이 끝났나 (국내 15:40, 미국 16:10 이후)."""
    t = dt.time(15, 40) if str(tz) == "Asia/Seoul" else dt.time(16, 10)
    return dt.datetime.now(tz) >= dt.datetime.combine(pd.Timestamp(date).date(), t, tzinfo=tz)


def regular(code, days=60):
    """(정규장 일봉, 시간대). 못 받으면 예외."""
    if not code.isdigit():
        return _daily(INDEX.get(code, code), days)
    err, best = None, None
    today = pd.Timestamp(dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).date())
    for sfx in (".KS", ".KQ"):            # 코스닥 종목도 .KS로 하루 늦은 자료가 나올 때가 있어서 더 최신인 쪽을 쓴다
        try:
            df, tz = _daily(code + sfx, days)
            if len(df) and df.index[-1] >= today - pd.Timedelta(days=12) and (best is None or df.index[-1] > best[0].index[-1]):
                best = df, tz
            if best and best[0].index[-1] >= today:
                break
        except Exception as e:
            err = e
    if best:
        return best
    raise ValueError(f"{code} 정규장 시세를 못 받았어요 ({type(err).__name__ if err else '자료 없음'})")


def patch(df, code, days=150):
    """네이버 일봉(df)의 최근 구간을 정규장 값으로 바꾼다. (바꾼 df, 성공 여부)"""
    try:
        y, _ = regular(code, days)
    except Exception:
        return df, False
    y = y[y.index >= max(df.index[0], y.index[0])]
    base = df.Volume.tail(20).median()
    y["Volume"] = y.Volume.where(y.Volume > 0, base)
    old = df[~df.index.isin(y.index)][["Open", "High", "Low", "Close", "Volume"]]
    return pd.concat([old, y]).sort_index().astype(float), True
