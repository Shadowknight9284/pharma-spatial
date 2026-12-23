# Models — 2024

_Generated 2026-12-16 23:22 UTC by `python -m analysis.models`._

All results are **associations**: M1-M3 compare prescribers or counties within one year, M5-M7 follow the same prescribers over time. Companies pay the prescribers and places that already prescribe the most, so none of these coefficients is a causal effect of promotion.

## M1. Prescriber-level: promotion and product share within class

Outcome: the product's share (percentage points) of the prescriber's 30-day fills in its class (e.g. Eliquis / all DOAC fills). Comparison: same specialty, same county (specialty and county fixed effects), controlling for the prescriber's class volume and payments naming rival products. Individual prescribers with >= 12 class fills; 95% CIs clustered by county.

| Product | Prescribers | % paid | Mean share | Paid vs unpaid (raw) | Paid, adjusted (pp) | Per log $ (pp) | Rival log $ (pp) |
|---|---:|---:|---:|---:|---:|---:|---:|
| ELIQUIS | 266,550 | 13.5% | 81.5 | 80.5 vs 81.6 | +2.3 [+1.7, +2.8] | +0.74 [+0.58, +0.90] | -0.75 [-0.87, -0.62] |
| XARELTO | 266,550 | 7.7% | 16.7 | 22.7 vs 16.2 | +3.4 [+2.9, +3.9] | +1.04 [+0.91, +1.18] | -0.28 [-0.39, -0.18] |
| JARDIANCE | 212,114 | 24.1% | 73.6 | 64.6 vs 76.5 | +0.4 [-0.2, +0.9] | +0.37 [+0.23, +0.52] | -3.88 [-4.05, -3.71] |
| FARXIGA | 212,114 | 20.4% | 25.8 | 42.6 vs 21.5 | +15.2 [+14.5, +15.9] | +4.06 [+3.90, +4.23] | -0.17 [-0.32, -0.02] |
| OZEMPIC | 192,735 | 28.0% | 57.1 | 56.7 vs 57.3 | +5.1 [+4.5, +5.7] | +1.68 [+1.49, +1.86] | -1.15 [-1.35, -0.94] |
| MOUNJARO | 192,735 | 26.2% | 17.5 | 24.7 vs 14.9 | +7.0 [+6.5, +7.5] | +2.02 [+1.89, +2.14] | -0.13 [-0.23, -0.04] |
| TRULICITY | 192,735 | 1.0% | 20.1 | 15.9 vs 20.2 | +0.9 [-0.3, +2.0] | +0.38 [-0.07, +0.82] | -1.55 [-1.65, -1.45] |
| DUPIXENT | 17,033 | 63.3% | 75.8 | 77.7 vs 72.4 | +8.1 [+6.7, +9.5] | +2.03 [+1.78, +2.28] | -1.75 [-2.04, -1.47] |

**Reading:** _Paid, adjusted_ is how many percentage points higher the product's share is among prescribers who received any payment naming it than among unpaid peers of the same specialty in the same county. _Rival log $_ should be negative if a competitor's promotion goes with a lower share for this product.

## M2. County-level: share of voice vs share of market

Outcome: product share of class fills in the county (pp). Regressor: product share of class promotion dollars in the county (pp). Product and county fixed effects, weighted by class fills; counties with >= $1,000 class promotion and >= 500 class fills.

| Class | Product x county cells | Counties | pp share per pp of voice |
|---|---:|---:|---:|
| DOAC | 1,579 | 543 | +0.060 [+0.040, +0.081] |
| GLP1 | 5,888 | 1,094 | +0.027 [+0.005, +0.049] |
| SGLT2 | 2,776 | 980 | +0.161 [+0.117, +0.204] |
| T2_BIOLOGIC | 2,524 | 366 | +0.094 [+0.056, +0.132] |

**Reading:** a slope of 0.10 means a county where a product gets 10 more points of its class's promotion has, on average, 1 more point of the class's fills, relative to that product elsewhere and to other products in that county.

## M3. County-level: what does promotion track beyond sales?

Outcome: log(1 + class promotion $ per 1,000 residents aged 65+). Regressors: log class fills per 1,000 aged 65+, disease prevalence (z), SVI (z), log median income, log population. OLS, then a spatial lag model (GM_Lag; 6-nearest-neighbour weights, row-standardised). Counties with >= 1,000 residents aged 65+.

### SGLT2 (burden = diabetes prevalence)

n = 2,604 counties · OLS R² = 0.52 · Moran's I of OLS residuals = 0.22 (p = 0.001) · spatial ρ = 0.26 (se 0.03)

| Term | OLS (se) | Spatial lag (se) |
|---|---:|---:|
| const | -19.464 (2.332) | -14.022 (2.314) |
| log_fills_pc | +1.298 (0.043) | +1.248 (0.041) |
| prev_z | +0.347 (0.047) | +0.163 (0.050) |
| svi_z | +0.007 (0.042) | -0.005 (0.039) |
| log_income | +0.821 (0.219) | +0.370 (0.215) |
| log_pop | +0.610 (0.031) | +0.509 (0.032) |

### GLP1 (burden = diabetes prevalence)

n = 2,613 counties · OLS R² = 0.42 · Moran's I of OLS residuals = 0.28 (p = 0.001) · spatial ρ = 0.25 (se 0.04)

| Term | OLS (se) | Spatial lag (se) |
|---|---:|---:|
| const | -17.334 (2.339) | -13.588 (2.274) |
| log_fills_pc | +1.264 (0.044) | +1.207 (0.042) |
| prev_z | +0.335 (0.047) | +0.192 (0.050) |
| svi_z | -0.038 (0.041) | -0.045 (0.039) |
| log_income | +0.826 (0.218) | +0.489 (0.211) |
| log_pop | +0.457 (0.030) | +0.393 (0.030) |

### DOAC (burden = coronary heart disease prevalence (AF not in PLACES))

n = 2,612 counties · OLS R² = 0.48 · Moran's I of OLS residuals = 0.16 (p = 0.001) · spatial ρ = 0.00 (se 0.04)

| Term | OLS (se) | Spatial lag (se) |
|---|---:|---:|
| const | -6.316 (2.290) | -6.268 (2.335) |
| log_fills_pc | +0.737 (0.038) | +0.738 (0.039) |
| prev_z | -0.028 (0.043) | -0.029 (0.045) |
| svi_z | +0.062 (0.038) | +0.062 (0.038) |
| log_income | -0.315 (0.211) | -0.319 (0.214) |
| log_pop | +0.710 (0.030) | +0.708 (0.036) |

### T2_BIOLOGIC (burden = asthma prevalence)

n = 1,207 counties · OLS R² = 0.55 · Moran's I of OLS residuals = 0.11 (p = 0.001) · spatial ρ = 0.05 (se 0.06)

| Term | OLS (se) | Spatial lag (se) |
|---|---:|---:|
| const | -8.735 (2.936) | -7.940 (3.026) |
| log_fills_pc | +1.021 (0.043) | +1.026 (0.043) |
| prev_z | -0.101 (0.046) | -0.098 (0.046) |
| svi_z | +0.045 (0.059) | +0.028 (0.062) |
| log_income | +0.184 (0.287) | +0.095 (0.299) |
| log_pop | +0.802 (0.045) | +0.795 (0.045) |

## M5. Two years: change in share when a prescriber starts or stops being paid (2023 → 2024)

Outcome: change in the product's share of the prescriber's class fills (pp) between the two years. Groups: started being paid for the product, stopped, paid both years; reference = paid neither year. Controls: change in log rival payments and log class volume; specialty and county fixed effects (i.e. specialty- and county-specific trends). Same prescriber in both years, >= 12 class fills each year. Anything fixed about the prescriber (habits, patient mix, existing loyalty) cancels out.

| Product | Prescribers | Started / stopped / both | Started paid (pp) | Stopped (pp) | Paid both years (pp) |
|---|---:|---:|---:|---:|---:|
| ELIQUIS | 213,682 | 9,956 / 12,954 / 22,563 | +0.11 [-0.23, +0.45] | -0.04 [-0.32, +0.23] | +0.40 [+0.20, +0.60] |
| XARELTO | 213,682 | 5,452 / 11,975 / 12,340 | +0.07 [-0.37, +0.50] | -0.08 [-0.37, +0.22] | -0.10 [-0.38, +0.18] |
| JARDIANCE | 156,078 | 11,461 / 10,806 / 30,840 | +0.62 [+0.15, +1.09] | +0.48 [-0.00, +0.96] | +1.10 [+0.80, +1.39] |
| FARXIGA | 156,078 | 10,267 / 12,925 / 25,539 | +0.64 [+0.14, +1.13] | -0.88 [-1.36, -0.41] | -1.12 [-1.48, -0.76] |
| OZEMPIC | 144,873 | 10,292 / 9,888 / 34,640 | -0.81 [-1.56, -0.06] | -1.66 [-2.34, -0.98] | -1.83 [-2.27, -1.39] |
| MOUNJARO | 144,873 | 9,527 / 11,231 / 32,323 | +2.62 [+2.17, +3.07] | +2.22 [+1.76, +2.69] | +4.32 [+3.96, +4.69] |
| TRULICITY | 144,873 | 340 / 10,146 / 1,274 | -1.22 [-3.88, +1.44] | -1.89 [-2.40, -1.38] | -1.70 [-2.82, -0.58] |
| DUPIXENT | 10,533 | 769 / 545 / 6,136 | -1.19 [-2.88, +0.50] | -0.37 [-2.37, +1.62] | -0.70 [-1.87, +0.47] |

**Reading:** _Started paid_ is how much more the product's share rose for prescribers who began receiving payments naming it than for never-paid peers of the same specialty in the same county. Still not proof of causation: companies may start paying prescribers whose use is already rising. If those who _stopped_ gained about as much as those who started (Mounjaro, 2024), the gain partly reflects who gets picked, or outlasts the payments.

## M6. Payment type: meals vs speaker fees

Same design as M1, with paid prescribers split into mutually exclusive groups: any speaker/faculty fee for the product; other non-meal payments (consulting, travel, education) but no speaker fee; meals only. Reference = unpaid. Then the M5 design restricted to prescribers unpaid for the product the year before: change in share by what they started receiving.

| Product | Meals only (n) | Other non-meal (n) | Speaker (n) | Meals only (pp) | Other non-meal (pp) | Speaker (pp) |
|---|---:|---:|---:|---:|---:|---:|
| ELIQUIS | 36,028 | 10 | 26 | +2.3 [+1.7, +2.8] | – | – |
| XARELTO | 20,174 | 23 | 221 | +3.1 [+2.6, +3.7] | – | +27.3 [+24.2, +30.5] |
| JARDIANCE | 50,587 | 81 | 423 | +0.3 [-0.3, +0.9] | -0.7 [-5.9, +4.5] | +13.8 [+11.7, +15.9] |
| FARXIGA | 43,002 | 60 | 245 | +15.2 [+14.5, +15.9] | +16.9 [+10.2, +23.6] | +23.6 [+20.8, +26.4] |
| OZEMPIC | 53,041 | 582 | 336 | +5.3 [+4.7, +5.9] | +4.2 [+2.3, +6.0] | +17.9 [+15.7, +20.0] |
| MOUNJARO | 50,154 | 115 | 185 | +7.0 [+6.5, +7.5] | +11.0 [+8.4, +13.6] | +12.8 [+10.1, +15.4] |
| TRULICITY | 1,882 | 0 | 7 | +0.9 [-0.3, +2.0] | – | – |
| DUPIXENT | 8,228 | 2,178 | 369 | +7.7 [+6.3, +9.1] | +10.8 [+9.0, +12.7] | +19.5 [+16.5, +22.6] |

**Meal dose** (meals-only prescribers, by number of meals naming the product; pp vs unpaid):

| Product | 1 meal | 2-4 | 5-9 | 10+ |
|---|---:|---:|---:|---:|
| ELIQUIS | +2.0 [+1.3, +2.6] | +2.5 [+1.9, +3.0] | +2.4 [+1.7, +3.1] | +3.2 [+2.3, +4.2] |
| XARELTO | +2.1 [+1.5, +2.7] | +3.8 [+3.1, +4.4] | +5.6 [+4.5, +6.7] | +8.2 [+6.3, +10.2] |
| JARDIANCE | -2.0 [-2.6, -1.4] | +0.8 [+0.0, +1.5] | +3.4 [+2.6, +4.3] | +4.7 [+3.7, +5.8] |
| FARXIGA | +11.7 [+11.0, +12.5] | +16.6 [+15.8, +17.4] | +21.5 [+20.6, +22.5] | +25.3 [+23.5, +27.2] |
| OZEMPIC | +4.6 [+3.9, +5.2] | +5.9 [+5.2, +6.6] | +6.8 [+5.9, +7.8] | +8.1 [+6.8, +9.3] |
| MOUNJARO | +5.3 [+4.8, +5.8] | +7.5 [+7.0, +8.1] | +9.8 [+9.1, +10.5] | +11.6 [+10.6, +12.7] |
| TRULICITY | +1.0 [-0.3, +2.4] | +0.2 [-1.5, +1.8] | – | – |
| DUPIXENT | +4.4 [+2.2, +6.5] | +6.1 [+4.3, +7.9] | +9.2 [+7.4, +11.0] | +12.1 [+10.2, +14.0] |

**Started receiving, 2023 → 2024** (prescribers unpaid for the product in 2023; change in share, pp vs those still unpaid):

| Product | Prescribers | Started meals only | Started other non-meal | Started speaker fees (shown if n >= 30) |
|---|---:|---:|---:|---:|
| ELIQUIS | 178,397 | +0.11 [-0.23, +0.45] (n=9,948) | too few (n=3) | too few (n=6) |
| XARELTO | 189,602 | +0.06 [-0.38, +0.50] (n=5,444) | too few (n=6) | too few (n=4) |
| JARDIANCE | 114,621 | +0.65 [+0.17, +1.13] (n=11,435) | too few (n=17) | too few (n=23) |
| FARXIGA | 117,794 | +0.65 [+0.15, +1.15] (n=10,261) | too few (n=12) | too few (n=7) |
| OZEMPIC | 100,626 | -1.08 [-1.86, -0.31] (n=10,126) | +0.71 [-3.61, +5.04] (n=175) | too few (n=10) |
| MOUNJARO | 101,597 | +2.59 [+2.13, +3.04] (n=9,505) | too few (n=28) | too few (n=4) |
| TRULICITY | 133,764 | -1.18 [-3.85, +1.50] (n=335) | too few (n=0) | too few (n=5) |
| DUPIXENT | 3,892 | -0.94 [-2.84, +0.96] (n=630) | +1.79 [-3.05, +6.63] (n=138) | too few (n=6) |

**Moving up from meals, 2023 → 2024** (prescribers who got only meals naming the product in 2023; change in share, pp vs those who stayed meals-only):

| Product | Prescribers | Became speaker | Dropped (no payment) |
|---|---:|---:|---:|
| ELIQUIS | 35,422 | too few (n=2) | n=12,920 |
| XARELTO | 23,801 | too few (n=23) | n=11,817 |
| JARDIANCE | 41,168 | +4.53 [+0.16, +8.91] (n=57) | -0.66 [-1.17, -0.14] (n=10,777) |
| FARXIGA | 37,882 | too few (n=17) | n=12,807 |
| OZEMPIC | 44,023 | -2.39 [-6.16, +1.39] (n=30) | -0.02 [-0.78, +0.75] (n=9,784) |
| MOUNJARO | 43,329 | too few (n=6) | n=11,227 |
| TRULICITY | 11,430 | too few (n=2) | n=10,155 |
| DUPIXENT | 5,256 | +3.67 [-6.47, +13.81] (n=32) | +0.03 [-2.00, +2.06] (n=465) |

**Reading:** meals are common, and starting them goes with a change of about a point or less for most products (Mounjaro is the exception). Speaker fees go to a small, stable group of each company's heaviest prescribers: almost nobody starts receiving them in a given year, so the large cross-sectional speaker gap cannot be separated from who gets picked.

## M7. Event study, 2022-2024: was share already rising before the first payment?

Prescribers with >= 12 class fills in all three years, not paid for the product in 2022. Cohorts by first year paid (2023 or 2024); never paid = controls. Product share of class fills (pp), with cohort-specific effects relative to the year before first payment, prescriber fixed effects, and specialty-by-year and county-by-year effects; 95% CIs clustered by county.

| Product | Prescribers | First paid 2023 / 2024 / never | Pre-trend: 2024 cohort in 2022 | 2024 cohort, year paid | 2023 cohort, year paid | 2023 cohort, a year later |
|---|---:|---:|---:|---:|---:|---:|
| ELIQUIS | 144,112 | 9,356 / 5,719 / 129,037 | +0.07 [-0.39, +0.53] | +0.12 [-0.32, +0.55] | +0.06 [-0.31, +0.43] | +0.21 [-0.23, +0.64] |
| XARELTO | 147,172 | 6,887 / 2,614 / 137,671 | -0.49 [-1.12, +0.13] | +0.15 [-0.41, +0.71] | +0.10 [-0.33, +0.53] | +0.24 [-0.30, +0.79] |
| JARDIANCE | 75,013 | 7,723 / 5,123 / 62,167 | +1.73 [+1.04, +2.41] | +0.64 [+0.03, +1.25] | -0.40 [-0.99, +0.19] | +1.19 [+0.42, +1.95] |
| FARXIGA | 79,471 | 8,730 / 4,843 / 65,898 | -1.31 [-2.01, -0.61] | +0.97 [+0.33, +1.61] | +2.50 [+1.93, +3.07] | +3.28 [+2.58, +3.99] |
| OZEMPIC | 63,308 | 6,486 / 4,366 / 52,456 | +0.77 [-0.27, +1.82] | -1.33 [-2.24, -0.42] | -0.60 [-1.54, +0.34] | -2.23 [-3.33, -1.13] |
| MOUNJARO | 69,371 | 9,565 / 4,364 / 55,442 | -0.97 [-1.38, -0.55] | +1.77 [+1.17, +2.37] | +2.94 [+2.60, +3.27] | +6.03 [+5.45, +6.62] |
| TRULICITY | 76,846 | 2,211 / 155 / 74,480 | +0.05 [-4.48, +4.59] | -0.87 [-4.54, +2.79] | +0.04 [-1.42, +1.50] | -0.53 [-2.21, +1.15] |
| DUPIXENT | 2,362 | 479 / 301 / 1,582 | -0.44 [-2.48, +1.60] | -2.29 [-5.25, +0.67] | -0.50 [-3.31, +2.31] | -0.31 [-3.67, +3.05] |

**Reading:** the pre-trend column is the 2024 cohort's share in 2022 relative to 2023, before any payment. Near zero = they were not already trending differently from never-paid peers, which makes the year-paid jump more believable. A negative value means their share was already rising into the first payment (companies picking up rising prescribers).

## Limits

* M1-M3 are one-year cross-sections: promotion is targeted at existing high prescribers (reverse causality). M5 compares the same prescriber across two years, which removes fixed differences between prescribers but not companies targeting prescribers whose use is already rising.
* M7 tests that directly: Farxiga's 2024 cohort was already rising in 2022, before its first payment, so part of its effect is targeting of rising prescribers. Mounjaro's 2024 cohort shows the same, a little smaller, and Jardiance's pre-period is not flat either. The 2023 cohort has no earlier year to check.
* Medicare Part D only; CMS suppresses cells under 11 claims; indication is inferred.
* Open Payments excludes rep detailing without a transfer of value, samples and DTC ads.
* M3's burden proxies are imperfect (no AF in PLACES; DOAC uses coronary heart disease).
