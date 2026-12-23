# pharma-spatial

[![ci](https://github.com/Shadowknight9284/pharma-spatial/actions/workflows/ci.yml/badge.svg)](https://github.com/Shadowknight9284/pharma-spatial/actions/workflows/ci.yml)

**Where do drug companies promote, where do their drugs sell, and where are the gaps?**
Seven free public datasets (Medicare Part D/B prescribing, CMS Open Payments, NPPES, FDA NDC,
CDC PLACES, CDC SVI, Census) joined in PostGIS for ~1 million prescribers, 3,100 counties,
26 brands in 5 drug classes, 2022–2024, then modelled (fixed effects, event study, spatial lag,
Gaussian process) and drawn as an interactive site.

**Live site: <https://shadowknight9284.github.io/pharma-spatial/>** (start with *Findings*)

![Mounjaro marketing-gap map: whitespace, contested, stronghold and efficient counties](docs/gap-map.png)

What it finds:

* **Promotion moves to the launch, and share follows.** Lilly cut Trulicity promotion from
  $1.9M to $39K (2022 → 2024) while launching Mounjaro at $9.9M, about $226 per Medicare fill in
  year one. Mounjaro went from 0.4% to 22% of GLP-1 fills; Trulicity fell from 49% to 19%.
* **Paid prescribers write more of the drug, mostly because they were picked.** Same-specialty,
  same-county paid prescribers have up to +15 points more share; following the same prescribers
  over three years removes most of that. Mounjaro is the main exception (+2.9 then +6.0 points
  after a first payment), but not clean evidence of an effect: the later cohort was already gaining
  about a point before it was paid, and prescribers who *stopped* being paid gained almost as much
  (+2.2) as those who started (+2.6).
* **Marketing whitespace is measurable.** A third of Mounjaro's and Farxiga's class market sits
  in counties where they are under-promoted *and* under-sold; reaching par there would take about
  $3.1M (Mounjaro) and $1.1M (Farxiga) more.
* **Promotion follows sales and population, not disease burden or vulnerability**, and it is
  clustered in space at the scale of metro areas / sales territories.

Grain of the core cube: **company × product × indication × prescriber (HCP) × county × year**.

## Quick start

```bash
docker compose up -d                      # Postgres 16 + PostGIS
pip install -r requirements.txt
export PHARMA_DSN=postgresql://pharma:pharma@localhost:5432/pharma
export PHARMA_DATA_DIR=./data             # see "Resources" below

python -m pipeline.run download --year 2024   # ~15 min at 20 MB/s (~18 GB)
python -m pipeline.run load     --year 2024   # ~20 min (COPY into raw.*)
python -m pipeline.run sql      --year 2024   # ~20 min: seeds + core + mart + QA
python -m pipeline.load_geo                   # county polygons -> geo.county_shape
python -m pipeline.export_web   --year 2024   # JSON for the website in web/
psql "$PHARMA_DSN" -f sql/examples/starter_queries.sql
python -m http.server -d web 8000             # open http://localhost:8000
```

Run the long steps inside `tmux` so they survive a dropped SSH session.
`python -m pipeline.load_raw --only <source>` and `python -m pipeline.download --only <source>`
redo a single source.

### Resources (one year, measured on the 2024 files)

| | |
|---|---|
| Downloads | ~18 GB (Open Payments 9.0 GB, Part D 4.1 GB, Part B 3.3 GB, NPPES 1.1 GB zip) |
| Postgres volume | ~60 GB after `sql` (raw tables are all-TEXT) |
| RAM | Postgres peaked ~19 GB of a 31 GB VM; `shared_buffers=2GB` |
| `/dev/shm` | `docker-compose.yml` sets `shm_size: 4gb`. Docker's 64 MB default makes parallel joins fail with *could not resize shared memory segment* |

`raw.*` tables are `UNLOGGED` (fast COPY). They survive a clean shutdown but are emptied after a
crash or `SIGKILL`, hence `stop_grace_period: 5m`. Run `CHECKPOINT` before recreating the container.

### Census API key (optional)

The Census API now rejects keyless calls. Without `CENSUS_API_KEY` the pipeline reads the keyless
ACS table-based summary files from www2.census.gov instead (same output). Set the key to use the API.

Test the whole pipeline in about 10 seconds without downloading anything:

```bash
PHARMA_DATA_DIR=/tmp/pharma_test python tests/make_synthetic.py
PHARMA_DATA_DIR=/tmp/pharma_test python -m pipeline.run load --year 2024
PHARMA_DATA_DIR=/tmp/pharma_test python -m pipeline.run sql  --year 2024
```

## Layout

```
pipeline/sources.py     source registry: catalog discovery + columns kept
pipeline/download.py    resumable downloads + manifest.json (url, sha256)
pipeline/load_raw.py    streamed COPY into raw.* (schema taken from file header)
pipeline/load_geo.py    county polygons -> geo.county_shape (PostGIS)
pipeline/export_web.py  aggregated JSON for the static site (no NPIs leave the DB)
pipeline/run.py         one CLI for every step
sql/00_schemas.sql      raw/ref/core/mart/qa schemas + helpers (num, norm_name, ndc9)
sql/10_ref.sql          curated mapping tables
sql/20_core.sql         prescriber, county, drug, rx_fact, payment_fact
sql/30_mart.sql         npi_brand_year, county_brand_year, npi_product_indication,
                        county_burden, county_product_indication, targeting_index, marketing_gap,
                        v_model_input
sql/40_qa.sql           qa.checks + worklists for the manual mapping
sql/examples/           starter analysis queries
seeds/*.csv             the hand-made mappings (start here when adding products)
tests/make_synthetic.py fake files with the real headers
web/                    static, interactive site (D3): maps, company and indication views
```

## Website

`web/` is a static site (plain HTML + D3 from a CDN, no build step) fed by
`python -m pipeline.export_web`, which writes a few MB of county- and company-level JSON to
`web/data/` (per-year county files under `web/data/y<year>/`). Nothing at prescriber (NPI)
level is exported.

* **Findings**: the five main results in plain language, with links into the other tabs.
* **Map**: any curated product and year (2022–2024), coloured by fills per 1,000 aged 65+, promotion $, promotion vs
  sales, promotion vs disease burden, class share, PLACES prevalence or SVI. Click a county for
  details; the linked scatter shows promotion share against sales share for every county.
* **Gaps**: where each product is promoted less than its class market justifies, and where it
  sells below its national share (`mart.marketing_gap`). Counties are labelled whitespace (low
  promotion, low share), contested (heavy promotion, losing), stronghold (heavy promotion,
  winning), wins without promotion, or near par (promotion within 0.8–1.25× of the market rate); a summary table covers every product, with the promotion
  needed to bring whitespace counties up to the product's national rate. The same layers, plus a
  class-level "use vs disease burden" (undertreated) index, are on the Map.
* **Companies**: parent companies, Medicare gross cost vs drug-attributed promotion.
* **Indications**: each product's fills, cost and promotion split by inferred indication.
* **About**: method, caveats and this build's `qa.checks`.

Preview locally with `python -m http.server -d web 8000`. To publish, enable GitHub Pages
(Settings → Pages → Source: GitHub Actions), then run the `pages` workflow
(`.github/workflows/pages.yml`, manual trigger) to deploy `web/`.

## Models

```bash
pip install -r requirements-analysis.txt
python -m analysis.models --year 2024   # ~10 s; needs `sql` (builds mart.npi_class_product)
python -m analysis.gp --year 2024       # ~25 min on 16 CPU cores (exact GPs + 5-fold CV)
pytest tests/                           # offline source-discovery tests
```

CI (`.github/workflows/ci.yml`) runs the tests, then the whole `load → sql` pipeline on synthetic
files with the real headers (`tests/make_synthetic.py`) against a throwaway PostGIS, and checks
every layer (`tests/check_synthetic_db.py`).

`analysis/models.py` writes `analysis/results/models.md` and `web/data/models.json` (Models tab).

| | Question | Design |
|---|---|---|
| M1 | Do prescribers paid for a product write more of it? | Prescriber x product within class; share of class fills ~ paid, with specialty + county fixed effects, class volume, rival payments; SEs clustered by county (pyfixest) |
| M2 | Does share of voice track share of market? | County x product; fill share ~ promotion share, product + county fixed effects |
| M3 | What does promotion track beyond sales? | County x class; promotion per 65+ ~ sales, disease burden, SVI, income, population; OLS + spatial lag (PySAL spreg, 6-NN weights), Moran's I |
| M4 | How much of promotion is location, and which covariates matter? | Same county outcome; additive Gaussian process (GPyTorch): local + regional Matérn kernels on projected km + ARD RBF kernel on the covariates; learned spatial ranges, variance shares, covariate effect curves, 5-fold CV vs linear (`analysis/gp.py` → `analysis/results/gp.md`, `web/data/gp.json`) |
| M5 | Does share change when a prescriber starts or stops being paid? | Same prescriber, two years; change in share ~ started / stopped / paid-both vs never paid, change in rival payments and class volume, specialty + county fixed effects (needs year-1 loaded) |
| M6 | Which kind of payment goes with share: meals, speaker fees, other? | M1 split by payment type (meals only / other non-meal / speaker), plus meal-count dose bins; two-year starts by type and meals-only prescribers moving up to speaker fees (groups under 30 not estimated) |
| M7 | Was share already rising before the first payment? | Event study, three years (needs year-1 and year-2 loaded): cohorts by first year paid vs never paid, balanced panel, prescriber + specialty-by-year + county-by-year fixed effects; the 2024 cohort's 2022 point is the pre-trend check |

2024 headline: paid prescribers have a higher share of the promoted product than same-specialty,
same-county peers (Farxiga +15 pp, Dupixent +8, Xarelto +3, Eliquis +2, Jardiance ~0); rival
promotion goes with lower share; county promotion follows sales and population, with disease burden
adding a little only for the diabetes classes (SGLT2s, GLP-1s) and SVI adding nothing.

Two years (M5, 2023 → 2024) shrink that a lot: within the same prescriber, starting to be paid goes
with +0.6 pp for Farxiga (and stopping with -0.9 pp), and nothing detectable for Eliquis, Xarelto or
Dupixent. Most of the cross-sectional gap is who gets paid (targeting), not a change after payment.

By payment type (M6), speaker-fee prescribers have by far the highest share (+13 to +27 pp), and
share rises with the number of meals. But speaker fees go to a small, stable group: too few
prescribers start on speaker fees from nothing to estimate, and meals-only prescribers who move up
to speaker fees show a detectable gain only for Jardiance (+4.5 pp, wide CI).

GLP-1s (added with 2022-2024 loaded): paid prescribers write more Mounjaro (+7.0 pp) and Ozempic
(+5.1 pp). Over time Mounjaro's paid prescribers keep gaining (M5 +2.6 pp on starting payment, but
also +2.2 pp on stopping, so part of it is probably who gets picked) while Ozempic's lose share, consistent with Novo paying high-volume diabetes prescribers whose patients
are moving to Mounjaro.

The three-year event study (M7, 2022-2024) gives clean pre-trends and no effect for Eliquis and
Xarelto. Mounjaro's 2023 cohort gains +2.9 pp in its first paid year and +6.0 pp the next, with a
small pre-trend (-1.0 pp) in the 2024 cohort. Farxiga's 2024 cohort was already rising before its first payment (2022 point -1.3 pp), so
part of its effect is companies picking up rising prescribers, though the 2023 cohort's +2.5 / +3.3 pp
is larger than that trend. Jardiance's pre-period is not flat either, so its estimates are not
credible as effects.

The GP (M4) finds two spatial scales in county promotion for SGLT2s, DOACs and GLP-1s, a local one
(~100-150 km: metro areas / territories) and a regional one (~1,300-2,300 km); T2 biologics show only
broad structure (~4% of variance). Location adds real out-of-sample fit over the covariates alone
(CV R² 0.51 → 0.62 for SGLT2, 0.42 → 0.57 for GLP-1, 0.48 → 0.58 for DOACs, 0.55 → 0.60 for T2
biologics), removing the leftover spatial clustering in the errors. Sales and population carry most
of the covariate signal; prevalence, SVI and income curves are nearly flat. Refit on 2023
(`python -m analysis.gp --year 2023 --archive`, then `--year 2024 --compare 2023`), the fit gains are
the same and the county-level location effect correlates 0.88-0.94 across years. The local range itself is
less certain: for SGLT2s it is 102 km on 2024 data and 284 km on 2023.

To load earlier years: `python -m pipeline.run all --year 2023` (and `--year 2022` for M7), then
rerun `load --year 2024 && sql --year 2024` so the dimension tables and the website describe 2024
(fact tables keep every year).

## Two tiers

* **Auto tier**: every Part D brand. Company comes from CMS Part D Spending by Drug,
  class from FDA EPC, and Open Payments product names are matched by brand name,
  then by brand prefix, then by NDC. Output: `mart.county_brand_year`, `mart.company_county_year`.
* **Curated tier**: products listed in `seeds/product.csv`. Brand variants roll up to
  one product, Part B J-codes are included, and fills are split across indications
  by prescriber specialty. Output: `mart.county_product_indication`, `mart.targeting_index`.

## What you have to do by hand

1. **Product list and aliases** (`seeds/product.csv`, `seeds/product_alias.csv`).
   Pick the products and competitive classes, and list every brand string and Part B
   HCPCS code. Use `qa.v_uncurated_top_brands` and `qa.v_unmatched_op_products` as worklists.
2. **Specialty → indication rules** (`seeds/specialty_indication.csv`). The split
   weights are starting guesses. Calibrate them against label shares, published
   patient-mix data, or what you know from industry. Check `qa.v_unmapped_specialties`.
   The CMS specialty strings must match exactly (e.g. `Allergy/ Immunology` has a space).
3. **Indication → disease measure** (`seeds/indication_measure.csv`). CDC PLACES only
   covers some diseases (asthma, COPD, diabetes, CHD; CKD is mapped but missing from the current release). Atopic dermatitis, AF,
   EoE and CRSwNP fall back to the 65+ population.
4. **Company parents** (`seeds/company_parent.csv`). Open Payments lists the paying legal
   entity (BMS pays mostly as "E.R. Squibb & Sons" and Celgene; Sanofi as Genzyme), and Part D
   gives a 15-character truncated manufacturer ("BMS PRIMARYCARE"). Regex rules map both to a
   parent *as of the data year*; unmatched names are their own parent. Worklist:
   `qa.v_unmapped_companies`. Output: `mart.parent_company_year`, `mart.company_county_year`.
   Co-promoted products (Eliquis: BMS/Pfizer) keep both names in `ref.product.company`.
5. **Validate a few numbers.** Compare national totals with CMS Part D Spending by Drug
   and the Open Payments company summaries before trusting any map.

## Validation (2024)

* Part D prescriber file vs CMS Part D Spending by Drug: Eliquis 95.7% of $20.8B, Jardiance 93.4% of
  $11.4B, Dupixent (Pen + Syringe) 83% of $2.5B. The gap is CMS small-cell suppression, which
  hits specialty drugs hardest.
* `core.payment_fact` reproduces the raw undisputed Open Payments total to the dollar ($3,423.4M):
  the equal split across up to five products loses nothing.
* 72% of drug-attributed payment dollars match a Part D/B brand. Most of the rest is for products
  with no Part D/B prescriber rows at all (Comirnaty $178M, Pluvicto $64M, hospital-only drugs);
  bridging Open Payments names to Part B HCPCS via FDA generic names would recover only ~$14M.

## Known limits

* Medicare only (mostly 65+). There is no commercial or Medicaid prescriber-level data.
* Wegovy and Zepbound (obesity) are heavily promoted but Part D did not cover weight loss in 2024,
  so they are left out of the GLP-1 class.
* The Gaps tab can only see Open Payments promotion: a county reached through rep visits, samples or
  TV advertising can still look under-promoted.
* CMS suppresses cells under 11 claims or beneficiaries, which undercounts rural HCPs and rare drugs.
* Part D has no diagnoses, so indication is inferred from specialty.
* TRx = claims. NRx/NBRx can't be observed in public data; claims per beneficiary is only a rough proxy.
* `gross_cost` is before rebates. Net revenue is often far lower.
* Open Payments covers meals, fees and travel, not sales-rep salaries, samples or DTC ads.
  When a payment names several products, the amount is split equally among them.
* Promotion is targeted at high prescribers, so these associations are not causal.
* `targeting_vs_sales` is a ratio of shares and explodes when a product's national payment pool is
  small (Lantus: one $4K payment -> 1,200x). Use `targeting_vs_sales_sm` (adds 1% of the national
  pool to both sides, pulling thin cells toward 1) and
  filter on `enough_evidence` (>= 10 payments and >= 120 fills).
* Connecticut replaced its 8 counties with 9 planning regions in 2022. ZIPs are mapped to the new
  regions through 2020 towns (`zcta_cousub` + Census `ct_cousub_xwalk`) so CT joins ACS, SVI and TIGER.
* The website draws Puerto Rico as an inset; other territories have no ACS/PLACES coverage and are not drawn.
* The current CDC PLACES release has no diabetes, coronary heart disease or asthma estimates for
  Kentucky or Pennsylvania (only 5 of 40 measures), so both drop out of M3, M4 and the burden metrics
  that use those measures (`mart.county_burden` leaves them empty rather than swapping in the 65+ population).

## License

[MIT](LICENSE). The source datasets keep their own terms.
