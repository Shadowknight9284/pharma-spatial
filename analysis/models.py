"""
Statistical models on the 2024 cube. Run after `python -m pipeline.run sql`.

    pip install -r requirements-analysis.txt
    python -m analysis.models --year 2024

Writes analysis/results/models.md (tables + plain-English reading) and
web/data/models.json (for the website's Models tab).

All of them are associations (M1-M3 within one year, M5-M7 over time). Companies target high
prescribers and high-volume areas, so none of the coefficients are causal
effects of promotion. See "Limits" in the generated report.

M1  Prescriber level, within class: is getting a product's promotion
    associated with a higher share of that product in the prescriber's
    class fills, vs same-specialty peers in the same county?
M2  County level, within class: share of voice (product's share of class
    promotion) vs share of market (product's share of class fills).
M3  County level, per class: after accounting for sales, does promotion
    track disease burden, vulnerability or income? Spatial lag model.
M4  Gaussian process: see analysis/gp.py.
M5  Two years, same prescriber: change in share when payments start or stop.
M6  M1 and M5 split by payment type (meals, speaker fees, other).
M7  Three-year event study by year of first payment.
"""
from __future__ import annotations

import argparse
import json
import os
import warnings
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import psycopg

warnings.filterwarnings("ignore")

ROOT = Path(__file__).resolve().parent.parent
DSN = os.environ.get("PHARMA_DSN", "postgresql://pharma:pharma@localhost:5432/pharma")
OUT_MD = ROOT / "analysis" / "results" / "models.md"
OUT_JSON = ROOT / "web" / "data" / "models.json"

M1_PRODUCTS = ["ELIQUIS", "XARELTO", "JARDIANCE", "FARXIGA", "OZEMPIC", "MOUNJARO", "TRULICITY", "DUPIXENT"]
M3_CLASSES = {  # class -> (PLACES measure used as burden, label)
    "SGLT2": ("DIABETES", "diabetes prevalence"),
    "GLP1": ("DIABETES", "diabetes prevalence"),
    "DOAC": ("CHD", "coronary heart disease prevalence (AF not in PLACES)"),
    "T2_BIOLOGIC": ("CASTHMA", "asthma prevalence"),
}


def sql_df(conn, q, **p) -> pd.DataFrame:
    with conn.cursor() as cur:
        cur.execute(q, p)
        cols = [d.name for d in cur.description]
        return pd.DataFrame(cur.fetchall(), columns=cols)


def num(df, cols):
    for c in cols:
        df[c] = pd.to_numeric(df[c], errors="coerce").astype(float)
    return df


# ---------------------------------------------------------------- M1
def m1(conn, year):
    import pyfixest as pf

    rows = []
    for pid in M1_PRODUCTS:
        df = sql_df(conn, """
            SELECT npi, specialty, county_fips, class_fills, share, pay_usd, rival_pay_usd, n_meals
            FROM mart.npi_class_product
            WHERE year = %(y)s AND product_id = %(p)s AND entity_type = '1'
              AND class_fills >= 12 AND specialty IS NOT NULL AND county_fips IS NOT NULL
        """, y=year, p=pid)
        num(df, ["class_fills", "share", "pay_usd", "rival_pay_usd", "n_meals"])
        df = df[df.groupby("specialty")["npi"].transform("size") >= 50]
        df["paid"] = (df.pay_usd > 0).astype(float)
        df["meal_only"] = ((df.pay_usd > 0) & (df.pay_usd < 100)).astype(float)
        df["log_pay"] = np.log1p(df.pay_usd)
        df["log_rival_pay"] = np.log1p(df.rival_pay_usd)
        df["log_class_fills"] = np.log(df.class_fills)
        df["share_pp"] = 100 * df.share

        fit_a = pf.feols("share_pp ~ paid + log_rival_pay + log_class_fills | specialty + county_fips",
                         data=df, vcov={"CRV1": "county_fips"})
        fit_b = pf.feols("share_pp ~ log_pay + log_rival_pay + log_class_fills | specialty + county_fips",
                         data=df, vcov={"CRV1": "county_fips"})
        ta, tb = fit_a.tidy(), fit_b.tidy()
        rows.append({
            "product": pid, "n_npi": int(len(df)), "pct_paid": float(df.paid.mean()),
            "mean_share_pp": float(df.share_pp.mean()),
            "mean_share_paid": float(df.loc[df.paid == 1, "share_pp"].mean()),
            "mean_share_unpaid": float(df.loc[df.paid == 0, "share_pp"].mean()),
            "paid_pp": float(ta.loc["paid", "Estimate"]),
            "paid_lo": float(ta.loc["paid", "2.5%"]), "paid_hi": float(ta.loc["paid", "97.5%"]),
            "rival_pp_per_log": float(ta.loc["log_rival_pay", "Estimate"]),
            "rival_lo": float(ta.loc["log_rival_pay", "2.5%"]), "rival_hi": float(ta.loc["log_rival_pay", "97.5%"]),
            "logpay_pp": float(tb.loc["log_pay", "Estimate"]),
            "logpay_lo": float(tb.loc["log_pay", "2.5%"]), "logpay_hi": float(tb.loc["log_pay", "97.5%"]),
            "r2_within": float(getattr(fit_a, "_r2_within", np.nan)),
        })
        print(f"  M1 {pid}: n={len(df):,} paid={rows[-1]['paid_pp']:+.2f}pp")
    return rows


# ---------------------------------------------------------------- M2
def m2(conn, year):
    import pyfixest as pf

    df = sql_df(conn, """
        WITH t AS (
          SELECT t.*, sum(pay_usd)   OVER (PARTITION BY year, county_fips, class_id) AS class_pay,
                      sum(fills_30d) OVER (PARTITION BY year, county_fips, class_id) AS class_fills
          FROM mart.targeting_index t WHERE year = %(y)s
        )
        SELECT county_fips, product_id, class_id, class_share, pay_usd, class_pay, class_fills
        FROM t
        WHERE class_pay >= 1000 AND class_fills >= 500
          AND class_id IN ('DOAC', 'SGLT2', 'GLP1', 'T2_BIOLOGIC')
    """, y=year)
    num(df, ["class_share", "pay_usd", "class_pay", "class_fills"])
    df["sov"] = df.pay_usd.fillna(0) / df.class_pay
    df["som_pp"], df["sov_pp"] = 100 * df.class_share.fillna(0), 100 * df.sov
    out = []
    for cls, g in df.groupby("class_id"):
        g = g[g.groupby("product_id")["county_fips"].transform("size") >= 30]
        fit = pf.feols("som_pp ~ sov_pp | product_id + county_fips", data=g,
                       vcov={"CRV1": "county_fips"}, weights="class_fills")
        t = fit.tidy()
        out.append({"class": cls, "n": int(len(g)), "n_counties": int(g.county_fips.nunique()),
                    "beta": float(t.loc["sov_pp", "Estimate"]),
                    "lo": float(t.loc["sov_pp", "2.5%"]), "hi": float(t.loc["sov_pp", "97.5%"])})
        print(f"  M2 {cls}: beta={out[-1]['beta']:.3f}")
    return out


# ---------------------------------------------------------------- M3
def m3(conn, year):
    import geopandas as gpd
    import libpysal
    import spreg
    from esda.moran import Moran

    geo = gpd.read_postgis("SELECT county_fips, geometry FROM geo.county_shape", conn, geom_col="geometry")
    out = []
    for cls, (measure, mlabel) in M3_CLASSES.items():
        df = sql_df(conn, """
            SELECT t.county_fips,
                   sum(t.pay_usd) AS pay, sum(t.fills_30d) AS fills,
                   max(c.pop_65p) AS pop65, max(c.pop_total) AS pop_total,
                   max(c.svi_overall) AS svi, max(c.median_hh_income) AS income,
                   max(dp.prevalence_pct) AS prev
            FROM mart.targeting_index t
            JOIN core.county c USING (county_fips)
            LEFT JOIN core.disease_prev dp ON dp.county_fips = t.county_fips AND dp.measure_id = %(m)s
            WHERE t.year = %(y)s AND t.class_id = %(c)s
            GROUP BY 1
        """, y=year, c=cls, m=measure)
        num(df, ["pay", "fills", "pop65", "pop_total", "svi", "income", "prev"])
        df = df[(df.pop65 >= 1000) & (df.fills > 0)].dropna(subset=["svi", "income", "prev"])
        df["y"] = np.log1p(1000 * df.pay.fillna(0) / df.pop65)          # promo $ per 1k aged 65+
        df["log_fills_pc"] = np.log(1000 * df.fills / df.pop65)          # sales per 1k aged 65+
        df["prev_z"] = (df.prev - df.prev.mean()) / df.prev.std()
        df["svi_z"] = (df.svi - df.svi.mean()) / df.svi.std()
        df["log_income"] = np.log(df.income)
        df["log_pop"] = np.log(df.pop_total)
        g = geo.merge(df, on="county_fips").reset_index(drop=True)
        cent = g.geometry.representative_point()
        w = libpysal.weights.KNN.from_dataframe(gpd.GeoDataFrame(geometry=cent), k=6)
        w.transform = "r"
        xs = ["log_fills_pc", "prev_z", "svi_z", "log_income", "log_pop"]
        y, X = g[["y"]].values, g[xs].values
        ols = spreg.OLS(y, X, w=w, name_y="log promo per 1k 65+", name_x=xs, moran=True)
        mi = Moran(ols.u.flatten(), w)
        lag = spreg.GM_Lag(y, X, w=w, name_y="log promo per 1k 65+", name_x=xs)
        names = ["const"] + xs
        coef = {}
        for i, n in enumerate(names):
            coef[n] = {"ols": float(ols.betas[i][0]), "ols_se": float(ols.std_err[i]),
                       "lag": float(lag.betas[i][0]), "lag_se": float(lag.std_err[i])}
        rho = float(lag.betas[-1][0]); rho_se = float(lag.std_err[-1])
        out.append({"class": cls, "burden": mlabel, "n": int(len(g)), "coef": coef,
                    "rho": rho, "rho_se": rho_se, "moran_I": float(mi.I), "moran_p": float(mi.p_sim),
                    "r2_ols": float(ols.r2), "pr2_lag": float(lag.pr2)})
        print(f"  M3 {cls}: n={len(g)} rho={rho:.2f} moran={mi.I:.2f}")
    return out


# ---------------------------------------------------------------- M5
def m5(conn, year):
    """Two-year, within-prescriber change (year-1 -> year). Empty list if year-1 isn't loaded."""
    import pyfixest as pf

    has = sql_df(conn, "SELECT count(*) AS n FROM mart.npi_class_product WHERE year = %(y)s", y=year - 1)
    if int(has.n[0]) == 0:
        return []
    rows = []
    for pid in M1_PRODUCTS:
        df = sql_df(conn, """
            SELECT a.npi, a.specialty, a.county_fips,
                   a.class_fills AS cf1, b.class_fills AS cf0, a.share AS s1, b.share AS s0,
                   a.pay_usd AS p1, b.pay_usd AS p0, a.rival_pay_usd AS r1, b.rival_pay_usd AS r0
            FROM mart.npi_class_product a
            JOIN mart.npi_class_product b ON b.npi = a.npi AND b.product_id = a.product_id AND b.year = %(y0)s
            WHERE a.year = %(y)s AND a.product_id = %(p)s AND a.entity_type = '1'
              AND a.class_fills >= 12 AND b.class_fills >= 12
              AND a.specialty IS NOT NULL AND a.county_fips IS NOT NULL
        """, y=year, y0=year - 1, p=pid)
        num(df, ["cf1", "cf0", "s1", "s0", "p1", "p0", "r1", "r0"])
        df = df[df.groupby("specialty")["npi"].transform("size") >= 50]
        paid0, paid1 = df.p0 > 0, df.p1 > 0
        df["started"] = (~paid0 & paid1).astype(float)
        df["stopped"] = (paid0 & ~paid1).astype(float)
        df["always"] = (paid0 & paid1).astype(float)
        df["d_share_pp"] = 100 * (df.s1 - df.s0)
        df["d_log_rival"] = np.log1p(df.r1) - np.log1p(df.r0)
        df["d_log_class"] = np.log(df.cf1) - np.log(df.cf0)
        fit = pf.feols("d_share_pp ~ started + stopped + always + d_log_rival + d_log_class | specialty + county_fips",
                       data=df, vcov={"CRV1": "county_fips"})
        t = fit.tidy()
        g = lambda k: {"est": float(t.loc[k, "Estimate"]), "lo": float(t.loc[k, "2.5%"]), "hi": float(t.loc[k, "97.5%"])}
        rows.append({"product": pid, "n_npi": int(len(df)),
                     "n_started": int(df.started.sum()), "n_stopped": int(df.stopped.sum()),
                     "n_always": int(df.always.sum()),
                     "mean_d_share": float(df.d_share_pp.mean()),
                     "started": g("started"), "stopped": g("stopped"), "always": g("always"),
                     "rival": g("d_log_rival")})
        print(f"  M5 {pid}: n={len(df):,} started={rows[-1]['started']['est']:+.2f}pp "
              f"stopped={rows[-1]['stopped']['est']:+.2f}pp")
    return rows


# ---------------------------------------------------------------- M6
def _ptype(df, sfx=""):
    """Mutually exclusive payment profile: speaker > other non-meal > meals only > none."""
    sp = df["n_speaker" + sfx] > 0
    ot = ~sp & (df["n_other" + sfx] > 0)
    me = ~sp & ~ot & (df["n_meals" + sfx] > 0)
    return sp, ot, me


MIN_GROUP = 30     # smallest group whose coefficient is reported


def m6(conn, year):
    """Payment type: meals only vs speaker fees vs other non-meal. Cross-section + two-year start."""
    import pyfixest as pf

    out = []
    for pid in M1_PRODUCTS:
        df = sql_df(conn, """
            SELECT a.npi, a.specialty, a.county_fips, a.class_fills, a.share, a.rival_pay_usd,
                   a.n_meals, a.n_speaker, a.n_other, a.pay_usd,
                   b.class_fills AS cf0, b.share AS s0, b.rival_pay_usd AS r0,
                   b.n_meals AS n_meals0, b.n_speaker AS n_speaker0, b.n_other AS n_other0, b.pay_usd AS p0
            FROM mart.npi_class_product a
            LEFT JOIN mart.npi_class_product b ON b.npi = a.npi AND b.product_id = a.product_id AND b.year = %(y0)s
            WHERE a.year = %(y)s AND a.product_id = %(p)s AND a.entity_type = '1'
              AND a.class_fills >= 12 AND a.specialty IS NOT NULL AND a.county_fips IS NOT NULL
        """, y=year, y0=year - 1, p=pid)
        num(df, ["class_fills", "share", "rival_pay_usd", "n_meals", "n_speaker", "n_other", "pay_usd",
                 "cf0", "s0", "r0", "n_meals0", "n_speaker0", "n_other0", "p0"])
        df = df[df.groupby("specialty")["npi"].transform("size") >= 50].copy()
        sp, ot, me = _ptype(df)
        df["speaker"], df["other_nonmeal"], df["meals_only"] = sp.astype(float), ot.astype(float), me.astype(float)
        for lo, hi, nm in [(1, 1, "meals_1"), (2, 4, "meals_2_4"), (5, 9, "meals_5_9"), (10, 1e9, "meals_10p")]:
            df[nm] = (me & df.n_meals.between(lo, hi)).astype(float)
        df["share_pp"] = 100 * df.share
        df["log_rival_pay"] = np.log1p(df.rival_pay_usd)
        df["log_class_fills"] = np.log(df.class_fills)
        ctl = "log_rival_pay + log_class_fills | specialty + county_fips"
        t1 = pf.feols(f"share_pp ~ meals_only + other_nonmeal + speaker + {ctl}", data=df,
                      vcov={"CRV1": "county_fips"}).tidy()
        t2 = pf.feols(f"share_pp ~ meals_1 + meals_2_4 + meals_5_9 + meals_10p + other_nonmeal + speaker + {ctl}",
                      data=df, vcov={"CRV1": "county_fips"}).tidy()
        # None when the group is empty or too small (a product barely promoted that year)
        g = lambda t, k, data=df: ({"est": float(t.loc[k, "Estimate"]), "lo": float(t.loc[k, "2.5%"]),
                                    "hi": float(t.loc[k, "97.5%"])} if k in t.index and data[k].sum() >= MIN_GROUP else None)
        row = {"product": pid, "n_npi": int(len(df)),
               "n": {"meals_only": int(me.sum()), "other_nonmeal": int(ot.sum()), "speaker": int(sp.sum())},
               "cross": {k: g(t1, k) for k in ["meals_only", "other_nonmeal", "speaker"]},
               "meal_dose": {k: g(t2, k) for k in ["meals_1", "meals_2_4", "meals_5_9", "meals_10p"]},
               "start": None, "upgrade": None}
        # two-year: prescribers unpaid for this product in year-1, by what they started receiving in year
        d = df[(df.cf0 >= 12) & (df.p0 == 0)].copy()
        if len(d) > 1000:
            d["d_share_pp"] = 100 * (d.share - d.s0)
            d["d_log_rival"] = np.log1p(d.rival_pay_usd) - np.log1p(d.r0)
            d["d_log_class"] = np.log(d.class_fills) - np.log(d.cf0)
            t3 = pf.feols("d_share_pp ~ meals_only + other_nonmeal + speaker + d_log_rival + d_log_class"
                          " | specialty + county_fips", data=d, vcov={"CRV1": "county_fips"}).tidy()
            ns = {k: int(d[k].sum()) for k in ["meals_only", "other_nonmeal", "speaker"]}
            row["start"] = {"n_npi": int(len(d)), "n": ns,
                            **{k: g(t3, k, d) for k in ns if k in t3.index and ns[k] >= MIN_GROUP}}
        # upgrade: prescribers who got meals only in year-1; did moving up to speaker fees change share
        # more than staying on meals? (reference = still meals only; 'dropped' = no payment this year)
        sp0, ot0, me0 = _ptype(df, "0")
        u = df[(df.cf0 >= 12) & me0].copy()
        if len(u) > 1000:
            u["became_speaker"] = (u.n_speaker > 0).astype(float)
            u["dropped"] = (u.pay_usd == 0).astype(float)
            u["d_share_pp"] = 100 * (u.share - u.s0)
            u["d_log_rival"] = np.log1p(u.rival_pay_usd) - np.log1p(u.r0)
            u["d_log_class"] = np.log(u.class_fills) - np.log(u.cf0)
            nu = {"became_speaker": int(u.became_speaker.sum()), "dropped": int(u.dropped.sum())}
            row["upgrade"] = {"n_npi": int(len(u)), "n": nu}
            if min(nu.values()) >= MIN_GROUP:
                t4 = pf.feols("d_share_pp ~ became_speaker + dropped + d_log_rival + d_log_class"
                              " | specialty + county_fips", data=u, vcov={"CRV1": "county_fips"}).tidy()
                row["upgrade"] = {"n_npi": int(len(u)), "n": nu,
                                  "became_speaker": g(t4, "became_speaker", u), "dropped": g(t4, "dropped", u)}
        out.append(row)
        c = {k: (f"{v['est']:+.1f}" if v else "n/a") for k, v in row["cross"].items()}
        print(f"  M6 {pid}: meals {c['meals_only']} other {c['other_nonmeal']} speaker {c['speaker']} pp" + (f" | upgrade->speaker n={row['upgrade']['n']['became_speaker']}"
              if row["upgrade"] else ""))
    return out


# ---------------------------------------------------------------- M7
def m7(conn, year):
    """Event study over three years (year-2 .. year). Cohorts by first year paid; never-paid controls.
    Prescribers already paid in year-2 are dropped. Cohort-specific effects relative to the year
    before first payment (Sun & Abraham style), prescriber FE + specialty-by-year + county-by-year FE."""
    import pyfixest as pf

    y0, y1, y2 = year - 2, year - 1, year
    have = sql_df(conn, "SELECT count(DISTINCT year) AS n FROM mart.npi_class_product WHERE year BETWEEN %(a)s AND %(b)s",
                  a=y0, b=y2)
    if int(have.n[0]) < 3:
        return []
    out = []
    for pid in M1_PRODUCTS:
        df = sql_df(conn, """
            WITH p AS (
              SELECT npi, year, class_fills, share, pay_usd, rival_pay_usd, n_meals, n_speaker, n_other
              FROM mart.npi_class_product
              WHERE product_id = %(p)s AND year BETWEEN %(a)s AND %(b)s AND entity_type = '1' AND class_fills >= 12),
            bal AS (SELECT npi FROM p GROUP BY npi HAVING count(*) = 3)
            SELECT p.*, pr.specialty, pr.county_fips
            FROM p JOIN bal USING (npi) JOIN core.prescriber pr USING (npi)
            WHERE pr.specialty IS NOT NULL AND pr.county_fips IS NOT NULL
        """, p=pid, a=y0, b=y2)
        num(df, ["class_fills", "share", "pay_usd", "rival_pay_usd", "n_meals", "n_speaker", "n_other"])
        df["year"] = df.year.astype(int)
        paid = df[df.pay_usd > 0].groupby("npi").year.min()
        df["first"] = df.npi.map(paid)
        df = df[df["first"].isna() | (df["first"] > y0)].copy()          # drop already paid in year-2
        df = df[df.groupby("specialty")["npi"].transform("nunique") >= 50]
        df["share_pp"] = 100 * df.share
        df["log_rival_pay"] = np.log1p(df.rival_pay_usd)
        df["log_class_fills"] = np.log(df.class_fills)
        # cohort x year dummies; reference = year before first payment
        terms = {f"c{y2}_pre2": (y2, y0), f"c{y2}_e0": (y2, y2), f"c{y1}_e0": (y1, y1), f"c{y1}_e1": (y1, y2)}
        for k, (c, t) in terms.items():
            df[k] = ((df["first"] == c) & (df.year == t)).astype(float)
        fit = pf.feols(" + ".join(["share_pp ~ " + " + ".join(terms), "log_rival_pay", "log_class_fills"])
                       + " | npi + specialty^year + county_fips^year", data=df, vcov={"CRV1": "county_fips"})
        t = fit.tidy()
        g = lambda k: {"est": float(t.loc[k, "Estimate"]), "lo": float(t.loc[k, "2.5%"]),
                       "hi": float(t.loc[k, "97.5%"]), "p": float(t.loc[k, "Pr(>|t|)"])}
        npi_first = df.drop_duplicates("npi")["first"]
        row = {"product": pid, "years": [y0, y1, y2], "n_npi": int(df.npi.nunique()),
               "n_cohort": {str(y1): int((npi_first == y1).sum()), str(y2): int((npi_first == y2).sum()),
                            "never": int(npi_first.isna().sum())},
               **{k: g(k) for k in terms}}
        out.append(row)
        print(f"  M7 {pid}: n={row['n_npi']:,} pre-trend({y2} cohort, {y0}) {row[f'c{y2}_pre2']['est']:+.2f} "
              f"e0 {row[f'c{y2}_e0']['est']:+.2f} | {y1} cohort e0 {row[f'c{y1}_e0']['est']:+.2f} "
              f"e1 {row[f'c{y1}_e1']['est']:+.2f}")
    return out


# ---------------------------------------------------------------- report
def ci(b, lo, hi, d=2):
    return f"{b:+.{d}f} [{lo:+.{d}f}, {hi:+.{d}f}]"


def cid(c, d=2):
    """ci() from an {est, lo, hi} dict; '–' when the group was too small to estimate."""
    return "–" if not c else ci(c["est"], c["lo"], c["hi"], d)


def report(year, r1, r2, r3, r5=(), r6=(), r7=()) -> str:
    L = [f"# Models — {year}", "",
         f"_Generated {datetime.now(timezone.utc):%Y-%m-%d %H:%M} UTC by `python -m analysis.models`._", "",
         "All results are **associations**: M1-M3 compare prescribers or counties within one year, M5-M7 "
         "follow the same prescribers over time. Companies pay the prescribers and places that already "
         "prescribe the most, so none of these coefficients is a causal effect of promotion.", "",
         "## M1. Prescriber-level: promotion and product share within class", "",
         "Outcome: the product's share (percentage points) of the prescriber's 30-day fills in its "
         "class (e.g. Eliquis / all DOAC fills). Comparison: same specialty, same county "
         "(specialty and county fixed effects), controlling for the prescriber's class volume and "
         "payments naming rival products. Individual prescribers with >= 12 class fills; 95% CIs "
         "clustered by county.", "",
         "| Product | Prescribers | % paid | Mean share | Paid vs unpaid (raw) | Paid, adjusted (pp) | Per log $ (pp) | Rival log $ (pp) |",
         "|---|---:|---:|---:|---:|---:|---:|---:|"]
    for r in r1:
        L.append(f"| {r['product']} | {r['n_npi']:,} | {100*r['pct_paid']:.1f}% | {r['mean_share_pp']:.1f} | "
                 f"{r['mean_share_paid']:.1f} vs {r['mean_share_unpaid']:.1f} | "
                 f"{ci(r['paid_pp'], r['paid_lo'], r['paid_hi'], 1)} | "
                 f"{ci(r['logpay_pp'], r['logpay_lo'], r['logpay_hi'])} | "
                 f"{ci(r['rival_pp_per_log'], r['rival_lo'], r['rival_hi'])} |")
    L += ["", "**Reading:** _Paid, adjusted_ is how many percentage points higher the product's share "
          "is among prescribers who received any payment naming it than among unpaid peers of the "
          "same specialty in the same county. _Rival log $_ should be negative if a competitor's "
          "promotion goes with a lower share for this product.", "",
          "## M2. County-level: share of voice vs share of market", "",
          "Outcome: product share of class fills in the county (pp). Regressor: product share of "
          "class promotion dollars in the county (pp). Product and county fixed effects, weighted "
          "by class fills; counties with >= $1,000 class promotion and >= 500 class fills.", "",
          "| Class | Product x county cells | Counties | pp share per pp of voice |", "|---|---:|---:|---:|"]
    for r in r2:
        L.append(f"| {r['class']} | {r['n']:,} | {r['n_counties']:,} | {ci(r['beta'], r['lo'], r['hi'], 3)} |")
    L += ["", "**Reading:** a slope of 0.10 means a county where a product gets 10 more points of its "
          "class's promotion has, on average, 1 more point of the class's fills, relative to that "
          "product elsewhere and to other products in that county.", "",
          "## M3. County-level: what does promotion track beyond sales?", "",
          "Outcome: log(1 + class promotion $ per 1,000 residents aged 65+). Regressors: log class "
          "fills per 1,000 aged 65+, disease prevalence (z), SVI (z), log median income, log "
          "population. OLS, then a spatial lag model (GM_Lag; 6-nearest-neighbour weights, "
          "row-standardised). Counties with >= 1,000 residents aged 65+.", ""]
    for r in r3:
        L += [f"### {r['class']} (burden = {r['burden']})", "",
              f"n = {r['n']:,} counties · OLS R² = {r['r2_ols']:.2f} · Moran's I of OLS residuals = "
              f"{r['moran_I']:.2f} (p = {r['moran_p']:.3f}) · spatial ρ = {r['rho']:.2f} (se {r['rho_se']:.2f})", "",
              "| Term | OLS (se) | Spatial lag (se) |", "|---|---:|---:|"]
        for n, c in r["coef"].items():
            L.append(f"| {n} | {c['ols']:+.3f} ({c['ols_se']:.3f}) | {c['lag']:+.3f} ({c['lag_se']:.3f}) |")
        L.append("")
    if r5:
        L += [f"## M5. Two years: change in share when a prescriber starts or stops being paid ({year - 1} → {year})", "",
              "Outcome: change in the product's share of the prescriber's class fills (pp) between the two years. "
              "Groups: started being paid for the product, stopped, paid both years; reference = paid neither year. "
              "Controls: change in log rival payments and log class volume; specialty and county fixed effects "
              "(i.e. specialty- and county-specific trends). Same prescriber in both years, >= 12 class fills each "
              "year. Anything fixed about the prescriber (habits, patient mix, existing loyalty) cancels out.", "",
              "| Product | Prescribers | Started / stopped / both | Started paid (pp) | Stopped (pp) | Paid both years (pp) |",
              "|---|---:|---:|---:|---:|---:|"]
        for r in r5:
            L.append(f"| {r['product']} | {r['n_npi']:,} | {r['n_started']:,} / {r['n_stopped']:,} / {r['n_always']:,} | "
                     f"{ci(r['started']['est'], r['started']['lo'], r['started']['hi'])} | "
                     f"{ci(r['stopped']['est'], r['stopped']['lo'], r['stopped']['hi'])} | "
                     f"{ci(r['always']['est'], r['always']['lo'], r['always']['hi'])} |")
        L += ["", "**Reading:** _Started paid_ is how much more the product's share rose for prescribers who began "
              "receiving payments naming it than for never-paid peers of the same specialty in the same county. "
              "Still not proof of causation: companies may start paying prescribers whose use is already rising. If "
              "those who _stopped_ gained about as much as those who started (Mounjaro, 2024), the gain "
              "partly reflects who gets picked, or outlasts the payments.", ""]
    if r6:
        L += ["## M6. Payment type: meals vs speaker fees", "",
              "Same design as M1, with paid prescribers split into mutually exclusive groups: any speaker/faculty "
              "fee for the product; other non-meal payments (consulting, travel, education) but no speaker fee; "
              "meals only. Reference = unpaid. Then the M5 design restricted to prescribers unpaid for the product "
              "the year before: change in share by what they started receiving.", "",
              "| Product | Meals only (n) | Other non-meal (n) | Speaker (n) | Meals only (pp) | Other non-meal (pp) | Speaker (pp) |",
              "|---|---:|---:|---:|---:|---:|---:|"]
        for r in r6:
            n, c = r["n"], r["cross"]
            L.append(f"| {r['product']} | {n['meals_only']:,} | {n['other_nonmeal']:,} | {n['speaker']:,} | "
                     + " | ".join(cid(c[k], 1) for k in ["meals_only", "other_nonmeal", "speaker"]) + " |")
        L += ["", "**Meal dose** (meals-only prescribers, by number of meals naming the product; pp vs unpaid):", "",
              "| Product | 1 meal | 2-4 | 5-9 | 10+ |", "|---|---:|---:|---:|---:|"]
        for r in r6:
            m = r["meal_dose"]
            L.append(f"| {r['product']} | " + " | ".join(cid(m[k], 1)
                                                       for k in ["meals_1", "meals_2_4", "meals_5_9", "meals_10p"]) + " |")
        L += ["", f"**Started receiving, {year - 1} → {year}** (prescribers unpaid for the product in {year - 1}; "
              "change in share, pp vs those still unpaid):", "",
              f"| Product | Prescribers | Started meals only | Started other non-meal | Started speaker fees (shown if n >= {MIN_GROUP}) |",
              "|---|---:|---:|---:|---:|"]
        for r in r6:
            st = r["start"]
            if not st:
                continue
            cell = lambda k: (f"{ci(st[k]['est'], st[k]['lo'], st[k]['hi'])} (n={st['n'][k]:,})" if k in st
                              else f"too few (n={st['n'][k]})")
            L.append(f"| {r['product']} | {st['n_npi']:,} | {cell('meals_only')} | {cell('other_nonmeal')} | {cell('speaker')} |")
        L += ["", f"**Moving up from meals, {year - 1} → {year}** (prescribers who got only meals naming the product in "
              f"{year - 1}; change in share, pp vs those who stayed meals-only):", "",
              "| Product | Prescribers | Became speaker | Dropped (no payment) |", "|---|---:|---:|---:|"]
        for r in r6:
            u = r.get("upgrade")
            if u and "became_speaker" not in u:
                L.append(f"| {r['product']} | {u['n_npi']:,} | too few (n={u['n']['became_speaker']}) | "
                         f"n={u['n']['dropped']:,} |")
            elif u:
                L.append(f"| {r['product']} | {u['n_npi']:,} | "
                         f"{ci(u['became_speaker']['est'], u['became_speaker']['lo'], u['became_speaker']['hi'])} "
                         f"(n={u['n']['became_speaker']:,}) | {ci(u['dropped']['est'], u['dropped']['lo'], u['dropped']['hi'])} "
                         f"(n={u['n']['dropped']:,}) |")
        L += ["", "**Reading:** meals are common, and starting them goes with a change of about a point or less for most "
              "products (Mounjaro is the exception). Speaker fees go to a small, "
              "stable group of each company's heaviest prescribers: almost nobody starts receiving them in a given "
              "year, so the large cross-sectional speaker gap cannot be separated from who gets picked.", ""]
    if r7:
        y0, y1, y2 = r7[0]["years"]
        L += [f"## M7. Event study, {y0}-{y2}: was share already rising before the first payment?", "",
              f"Prescribers with >= 12 class fills in all three years, not paid for the product in {y0}. Cohorts by "
              f"first year paid ({y1} or {y2}); never paid = controls. Product share of class fills (pp), with "
              "cohort-specific effects relative to the year before first payment, prescriber fixed effects, and "
              "specialty-by-year and county-by-year effects; 95% CIs clustered by county.", "",
              f"| Product | Prescribers | First paid {y1} / {y2} / never | Pre-trend: {y2} cohort in {y0} | "
              f"{y2} cohort, year paid | {y1} cohort, year paid | {y1} cohort, a year later |",
              "|---|---:|---:|---:|---:|---:|---:|"]
        for r in r7:
            n = r["n_cohort"]
            c = lambda k: ci(r[k]["est"], r[k]["lo"], r[k]["hi"])
            L.append(f"| {r['product']} | {r['n_npi']:,} | {n[str(y1)]:,} / {n[str(y2)]:,} / {n['never']:,} | "
                     f"{c(f'c{y2}_pre2')} | {c(f'c{y2}_e0')} | {c(f'c{y1}_e0')} | {c(f'c{y1}_e1')} |")
        L += ["", f"**Reading:** the pre-trend column is the {y2} cohort's share in {y0} relative to {y1}, before "
              "any payment. Near zero = they were not already trending differently from never-paid peers, which "
              "makes the year-paid jump more believable. A negative value means their share was already rising "
              "into the first payment (companies picking up rising prescribers).", ""]
    L += ["## Limits", "",
          "* M1-M3 are one-year cross-sections: promotion is targeted at existing high prescribers "
          "(reverse causality). M5 compares the same prescriber across two years, which removes fixed "
          "differences between prescribers but not companies targeting prescribers whose use is already rising.",
          "* M7 tests that directly: Farxiga's 2024 cohort was already rising in 2022, before its first payment, "
          "so part of its effect is targeting of rising prescribers. Mounjaro's 2024 cohort shows the same, a little "
          "smaller, and Jardiance's pre-period is not flat either. The 2023 cohort has no earlier year to check.",
          "* Medicare Part D only; CMS suppresses cells under 11 claims; indication is inferred.",
          "* Open Payments excludes rep detailing without a transfer of value, samples and DTC ads.",
          "* M3's burden proxies are imperfect (no AF in PLACES; DOAC uses coronary heart disease).", ""]
    return "\n".join(L)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--year", type=int, default=2024)
    a = ap.parse_args(argv)
    with psycopg.connect(DSN) as conn:
        print("M1 prescriber-level ..."); r1 = m1(conn, a.year)
        print("M2 share of voice ...");   r2 = m2(conn, a.year)
        print("M3 spatial ...");          r3 = m3(conn, a.year)
        print("M5 two-year change ...");  r5 = m5(conn, a.year)
        print("M6 payment type ...");     r6 = m6(conn, a.year)
        print("M7 event study ...");      r7 = m7(conn, a.year)
    OUT_MD.parent.mkdir(parents=True, exist_ok=True)
    OUT_MD.write_text(report(a.year, r1, r2, r3, r5, r6, r7))
    OUT_JSON.write_text(json.dumps({"year": a.year, "m1": r1, "m2": r2, "m3": r3, "m5": r5, "m6": r6, "m7": r7},
                                   separators=(",", ":")))
    print(f"wrote {OUT_MD.relative_to(ROOT)} and {OUT_JSON.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
