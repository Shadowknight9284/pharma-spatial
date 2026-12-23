"""
After the pipeline has run on tests/make_synthetic.py output, check that every layer
was built and is not empty. Used by CI (.github/workflows/ci.yml).

    PHARMA_DSN=... python tests/check_synthetic_db.py
"""
import os
import sys

import psycopg

DSN = os.environ.get("PHARMA_DSN", "postgresql://pharma:pharma@localhost:5432/pharma")
NON_EMPTY = [
    "raw.partd_prov_drug", "raw.op_general", "raw.nppes",
    "ref.product", "ref.product_alias", "ref.drug_class",
    "core.prescriber", "core.county", "core.drug", "core.rx_fact", "core.payment_fact",
    "mart.npi_brand_year", "mart.npi_product_indication", "mart.county_product_indication",
    "mart.targeting_index", "mart.marketing_gap", "mart.npi_class_product", "qa.checks",
]
CHECKS = {
    "payments matched to a curated product":
        "SELECT count(*) FROM core.payment_fact WHERE product_id IS NOT NULL",
    "two-product payment split in half":
        "SELECT count(*) FROM core.payment_fact WHERE amount_alloc * 2 = amount_total",
    "gap positions are valid":
        "SELECT count(*) = 0 FROM mart.marketing_gap WHERE position NOT IN "
        "('whitespace','efficient','stronghold','contested','par','small')",
    "no disease burden where PLACES has no estimate (not a 65+ population stand-in)":
        "SELECT count(*) > 0 AND count(burden) = 0 FROM mart.targeting_index "
        "WHERE left(county_fips, 2) = '42' AND class_id = 'SGLT2'",
    "burden uses the product's default indication only":
        "SELECT count(*) > 0 AND bool_and(abs(t.burden - d.prevalence_pct / 100 * c.pop_total) < 1e-6) "
        "FROM mart.targeting_index t JOIN core.county c USING (county_fips) "
        "JOIN core.disease_prev d ON d.county_fips = t.county_fips AND d.measure_id = 'DIABETES' "
        "WHERE t.class_id = 'SGLT2'",
    "class shares add up to at most 1 per county (unpromoted products are left out)":
        "SELECT count(*) = 0 FROM (SELECT county_fips, class_id FROM mart.marketing_gap "
        "GROUP BY 1, 2 HAVING sum(class_share) > 1 + 1e-6) x",
}

fail = 0
with psycopg.connect(DSN) as conn:
    for t in NON_EMPTY:
        n = conn.execute(f"SELECT count(*) FROM {t}").fetchone()[0]
        ok = n > 0
        fail += not ok
        print(f"{'ok  ' if ok else 'FAIL'} {t}: {n} rows")
    for name, q in CHECKS.items():
        v = conn.execute(q).fetchone()[0]
        ok = bool(v)
        fail += not ok
        print(f"{'ok  ' if ok else 'FAIL'} {name}: {v}")
sys.exit(1 if fail else 0)
