# Solar YYC Energy Analyzer: working notes

Improving the live analyzer (claude.ai artifact "Solar YYC Energy Analyzer", version 1795728082-fe8d, Nov 26 2026) in steps.
Nothing has been published back to the live page. Felix approved "improve, don't rebuild" on Dec 16 2026.

## Files

| Path | What it is | In git |
|---|---|---|
| `index.html` | Page template for `build.py` (HTML shell; script bodies are replaced from `src/`). Since Dec 16 it is the anonymised page; the original live page is kept only in `private/original_live_page.html` | yes |
| `src/*.js` | The page's 16 inline scripts, split out. All edits happen here | yes |
| `build.py` | Puts `src/` back into the page and writes `dist/index.html`. With no edits since the last template refresh the output is byte-identical to `index.html`. Includes a privacy guard (below) | yes |
| `dist/index.html` | Built page to test or publish | no (rebuilt) |
| `harness/lib.js` | Loads the engine files in Node without the page, and builds the demo project (the UI's own `demoTables()`) or a project from a HUF | yes |
| `harness/snapshot.js` | Regression baseline: every value of every site result, flattened. `save <tag>` / diff against `<tag>`. Refuses to run if any analysis fails | yes |
| `harness/compare.js` | Key figures and changed values by area between two baselines | yes |
| `harness/bills_lock.js` + `bills_lock.json` | Demo bill-reconstruction lock: 1,762 bill lines (historic and forward rates), taken from the ORIGINAL engine | yes |
| `harness/golden_demo_v0.json` | Demo baseline from the original live engine | yes |
| `harness/golden_demo_current.json` | Demo baseline from the current engine | yes |
| `harness/golden_demo_step2.json` | Demo baseline after step 2: engine values plus the plan | yes |
| `harness/plan.js` | Prints the plan: `node harness/plan.js demo customer` or `... r1 internal` | yes |
| `harness/plan_check.js` | Plan checks (629, including every goal, step 5, battery sizing, solar load match and EV charging): group rules and order, lines add up, labels, customer/internal split, six-tool coverage, a "nothing to fix" case, contract-only and empty sites, sector defaults | yes |
| `harness/smoke.js` | Opens the built page in Chromium, runs the demo, opens the Development tab, reports page errors | yes |
| `harness/run.js` | One-off run on any HUF (output goes to `private/scratch/`) | yes |
| `private/` | Real customer files, their baselines, outputs and notes | **no** (git-ignored) |

## Privacy (only synthetic demo data may be built into the page)
- `private/` and `dist/` are in `.gitignore`. Real HUFs live only in `private/cases/`, and their baselines only in `private/baselines/`.
- Real cases are named by code in anything committed: **R1** = a real ENMAX D310 site, 15-minute HUF Oct 2025 to Oct 2026. The name mapping is in `private/cases/cases.json`.
- `build.py` refuses to write the page if it contains:
  - an identifier listed in `private/markers.txt` (site IDs, HUF file names), or
  - any customer name listed in `private/names.txt` (case-insensitive), or
  - any AUC Rule 010 HUF record.

  Tested: a planted site ID blocked the build.
- **Dec 16: names that were already in the original live page were removed** (Development tab, code comments, the solar cost benchmark). Case codes used instead: **A** = two-site Calgary D310 test against onBuild, **B** = multi-site recreation facility, **C** = FortisAlberta Rate 61 engine check, **Q1** = rooftop solar installer quote, **R1** as above. The mapping is in `private/cases/case_codes.md`.
- The first commit (`f0ab76b`) still has the original page, with those names, in its history. Squash it before pushing anywhere others can read.

## Field playbook: possible opportunities off the books (`C.FIELD_PLAYBOOK`, `C.fieldLevers`, `C.FIELD_RULES` in `src/strategy_v2.js`)
- Felix (Dec 18): "successful business is also off the books sometimes", and onBuild finds options the analyzer ruled out. Example from onBuild: a meter with no noticeable use can be bought out for a small fee or removed free.
- Each lever: detected from data the tool already has; shows what is at stake (CALCULATED from the tariff engine where possible, or "every 1¢/kWh is worth $X/yr"); a game plan (who to call, what to ask); its source and status.
- Never in the plan's totals. Internal view, internal report appendix and internal plan text only (open questions stay out of the customer view).
- Levers so far: low-use meter, site not on the retail contract, contract volume mismatch, long contract (ask before it ends), billed demand set by an old peak, invoice doesn't match the tariff (from the invoice reconciliation; only over-billed flagged lines count).
- Each lever also shows the rules of the site's own WSP (`C.FIELD_RULEBOOK`, `C.fieldRule`), with the clause. Rate-change items in the plan carry the WSP's rate-change rule as a watch line. A WSP with no rule on file says so; it never borrows another's.
- **Adding a lesson:** add an entry to `C.FIELD_PLAYBOOK` (title, source = who told us and when, status), its detection in `C.fieldLevers`, and tests in plan_check. When a lever works on a real deal, change its status to "confirmed (J-code, date)".

## WSP rules behind the playbook (read Dec 23, 2026; `C.FIELD_RULEBOOK`)
Felix asked (Dec 22): "do the maximum effort to find out" whether the off-the-books levers are real. Five parallel reads of the official documents (ENMAX, FortisAlberta, EPCOR, ATCO Electric, AUC rules). Every quote used in the tool was re-checked against the downloaded text.
- **Removing a low-use meter.** Possible everywhere, requested through the retailer. Free in the fee schedules of EPCOR (de-energize and remove meter: "No Charge") and ENMAX (permanent de-energization: "No charge"). But: ENMAX may charge the unrecovered part of its investment; FortisAlberta and ATCO have exit charges (buy-down inside the investment term, less salvage). So onBuild's "free or small fee" fits an old service whose investment is paid off; ask for the exit charge in writing first.
- **Seasonal shut-off doesn't save fixed charges** at ENMAX (all charges continue while temporarily de-energized, s.8.12), FortisAlberta (Idle Service Charges = minimum charges, Option C) or ATCO (Option F; reconnecting within 12 months back-bills the minimum). EPCOR: de-energizing is free; whether daily charges stop is not stated. Not a lever; don't promise it.
- **Ratchets.** No WSP resets one on request. Narrow waivers (ENMAX: outage restart, 90 days, trac@enmax.com; EPCOR: commissioning, maintenance, restoration, emergency, force majeure, 90 days, retcomm@epcor.com; ATCO: demand-management investment, outage or catastrophe). Paid route: lower the contract or minimum demand (buy-down); FortisAlberta's payment in lieu of notice also reduces the ratchet history.
- **Billing errors.** ENMAX 24 months both ways; FortisAlberta and EPCOR 8 years for overcharges, 11 months for undercharges (EPCOR: retailer disputes only 12 months back, so act fast); ATCO overcharges refunded with no stated limit, undercharges 2 years. Meter faults: about 3 months to 1 year. **A cheaper rate the site qualified for but wasn't on is not refunded for the past** (ENMAX s.4.6, ATCO s.4.9(a)); don't sell back-refunds on a rate change.
- **Moving load between meters.** Each site is billed on its own at every WSP; changing load needs the WSP's written permission. Only EPCOR explicitly forbids load splitting (standby sites, with a penalty). Combining meters only for special cases (ATCO oilfield plant sites; EPCOR >5,000 kVA). No general rule against arranging services found; treat as a WSP conversation, not a trick.
- **Retail contracts** (site missing, volume, long term): not set by the AUC or the tariffs; the contract governs. A site with no contract goes to the Rate of Last Resort if it uses under 250 MWh a year (EPCOR's RoLR page; the regulation itself wasn't reachable), otherwise to the default supplier.
- **Not reachable from here:** alberta.ca / open.alberta.ca / kings-printer (Billing Regulation, RoLR Regulation, consumer-protection rules), assets.enmax.com (ENMAX's current 2026 T&Cs and fee schedule; the 2025 AUC copies were used). Re-check ENMAX clauses when the current copy can be read.
- **Still needs a phone call or a deal:** whether a WSP actually waives an exit charge for a long-idle meter; how a retailer treats a removed site under the contract; seasonal charges at EPCOR.
- The source documents (PDF and text) were kept in the session scratchpad only, not in the repository; the clause numbers above and in `C.FIELD_RULEBOOK` are enough to find them again.

## The finished page on GitHub
- Since Dec 18, `dist/index.html` is committed with every update, so there is always a ready-to-open copy (download it from GitHub and double-click). Only synthetic demo data can be in it: `build.py` refuses to write the page if a name or identifier from `private/names.txt` / `private/markers.txt`, or a HUF record, would be in it.
- Always run `python3 build.py` before committing so the page matches the source.

## How to test
```
python3 build.py                       # writes dist/index.html (or refuses)
node harness/bills_lock.js             # demo bills must be identical
node harness/snapshot.js step4f        # 0 changed = no unintended change (engine, plan, goal, step 5, battery, solar sizing, EV and screening values)
node harness/plan_check.js             # plan rules, must end "0 failed"
node harness/compare.js demo v0 current
node harness/compare.js r1 v0 current  # needs private/
node harness/smoke.js "$PWD/dist/index.html" "$PWD/private/scratch/smoke.png"
```
After a reviewed, intended change: `node harness/snapshot.js save <new tag>` and log it in the in-tool change log (`CHANGELOG` in `src/ui.js`).

## Done

### Step 0: setup
Byte-identical rebuild, Node harness, baselines from the original engine (tag `v0`) and the current one (`current`), demo bill lock.

### Fix 1: WSP-dated peaks and the ratchet window (`src/core.js`)
- `hufDatedPeaks()`: ENMAX HUF demand records that carry a peak timestamp (code 4100 in R1) give the peaks from before the interval data, with their dates (record value ÷ 90%).
- `ratchet()`: dated peaks count only while they are inside the window. With `ratchetWindow: "wsp_month"`, the window starts at the start of the same billing period one year earlier.
  It is used only when the WSP's records match every period that way. It is labelled DERIVED with a warning, because the tariff text says "365 days ending with the last day of the bill period".
- The HUF comparison infers code roles from the file: when B = max(4080, A) in every period, A is the ratchet. In R1, 4000 = max(4080, 4100), so 4100 is compared with the engine's ratchet.
- `C.analyzeSite()` tries, in order: the tariff window with dated peaks, then the WSP window. If neither matches every record, it falls back to the old single back-calculated peak (`fitPrior`).

### Fix 2: isolated peaks (`src/core.js`)
- `M.isolated`: the month's normal level is its 4th-highest daily peak. An event is a day more than 25% and 5 kVA/kW above it, up to 3 days, capped at the highest normal day.
  The old rule compared with the 2nd-highest day at 8%, which missed two-day events and flagged noise. Thresholds are first proposals to tune.
- The steady-state value also treats WSP-dated earlier spikes as events when they are above the event limit for the site's normal load. Year 1 keeps them (they already happened).
- The D310 → D300 review lists peaks above 150 kVA (data + WSP records) and the date the D310 test stopped being met. It is marked as depending on peak prevention.
- The UI's opportunity detail shows Watch out for / Notes / Risk. The Development tab has a Change log table.

## What changed against the original engine (v0 → current)

**Demo (synthetic): no number changed.** All 1,762 bill lines are identical, and every bill total, ratchet premium and opportunity value is unchanged.
Changes are text and new fields only:
- The peak description now states the rule.
- The D300 review lists the 150 kVA peaks and is marked as depending on peak prevention.
- New fields: `elig.over150`, `S.isolated.info.rule/ref/days`, `watch`, `notes`, `dependsOn`.
- The Foods plant's single designed event (Jan 14 2026) is still the only one found, and its value is unchanged.

**R1 (real, ENMAX D310):**

| Figure | Old engine | New engine | Why the new one is right |
|---|---|---|---|
| WSP billing-demand records matched | 14 of 24 | 24 of 24 | Billed demand now equals ENMAX's own code 4000 in every month. The old engine was wrong May–Sep 2026: it kept an assumed undated prior peak too long, and used a strict 365-day window ENMAX doesn't apply |
| Bills, last 12 months | (base) | 3.6% lower | Follows from the corrected billed demand (May–Sep) |
| Ratchet premium | (base) | lower by the same dollar amount | Same cause |
| D310 → D300 and D410 rate reviews | (base) | 3.5% and 5.7% lower | Both compare against the corrected D310 bill: less billed demand means a smaller demand-charge gap between classes |
| Prevent isolated peaks, year 1 | (base) | 0.8% higher | The March two-day event is now found (metered-demand saving in March) |
| Prevent isolated peaks, steady state | = year 1 | about 11× year 1 | Steady state now means a year with no spikes, including the three spikes ENMAX's own records show before the data. Year 1 stays low because those spikes already sit in the ratchet window |
| Period flags | 14 | 4 | 10 "ratchet look-back not covered" flags are gone because the WSP's dated records cover the window. The 4 holiday-status flags remain |
| "Billed demand held up by past peaks" (investigate) | shown | gone | The gap it flagged is now explained and priced in the ratchet premium |

Full figures for R1 are in `private/` (not committed).

## Open items
- Confirm the "same billing month a year later" ratchet window with ENMAX (it changes the month a peak drops out).
- Peak event thresholds (25%, 5 kVA, up to 3 days) are first proposals.
- The guard can only check names and identifiers listed in `private/`. On a machine without `private/`, only the HUF-record check runs.
- From Felix's brief, still open: case A Local Access Fee (do not change to match onBuild), CHP unverified, 30% starter solar placeholder.

## Step 2: the plan (`C.plan` in `src/strategy_v2.js`, panel on the Strategy tab)
**What it does**
- Three groups, in this order:
  1. **Changes that cost nothing:** rate class, billing errors, contract terms, when the big loads run.
  2. **Equipment that pays for itself,** ordered by payback.
  3. **Equipment that doesn't pay,** with a one-line reason each.
- "Nothing needs fixing" is said plainly. It names only the checks that actually ran. If demand or power factor couldn't be checked (no interval data), it says so and the plan's confidence is Low.
- **Combined bill:** comes from `C.stackSite`, run only on the plan's own measures. Each line shows what the measure adds after the ones above it, so the lines add up to the total.
  - A rate change stays in only if it still adds once the other measures are in.
  - Equipment is judged on what it adds inside the plan, not on its standalone value. Anything that stops paying leaves, and the stack is re-run.
- **Equipment with no price yet:** shown in group 2 as "pays back within 10 years at any installed price under $X" (and $/kVAR for PF).
- **Payment route per measure:**
  - Performance-based: rate, billing and demand fixes.
  - Purchase: for solar this shows the 30% Clean Technology ITC, CCA Class 43.1, carbon credits ($30/t × 0.4303 t/MWh, 02 Method) and Solar Club where modelled, with the retail exit fee as a cost line (new contract field `exit_fee`, $).
  - No capital (PPA / shared savings): the placement model where one exists.
- **Labels:** every number is MEASURED (read from a customer or supplier document), CALCULATED (measured inputs plus the verified tariff) or ASSUMED (rests on a team default or assumed input). A check fails if any dollar figure in the customer view has no label.
- **Confidence:** High / Medium / Low per measure. It drops for each missing input and names the document that restores it. Shown in the internal view only.
- **Customer view:** verdict, the three groups, the combined bill and the next step (documents to send). No confidence, risks, watch-outs, approvals or open items.
- **Internal view:** everything, plus the items not placed yet, alternatives considered and six-tool coverage for every site.
- **Solar isn't judged until a retail energy price is on file.** Without one it is valued on delivery charges only, and calling it "doesn't pay" would be wrong. It goes under "not placed yet".
- **Battery:** if a free peak-prevention measure exists, it says scheduling does the same for free. Otherwise it reports the battery screen (kWh needed per kVA shaved) and that a price is needed.

**Fix found while building it:** `C.stackSite` valued peak prevention at its first-year figure. It kept ENMAX's dated earlier spikes in the ratchet, while the peaks measure on its own (Fix 1) removes them. Both now use `C.dropPriorEvents`. `stackSite(sr, { firstYear: true })` gives the first-year figure.

**What moved**
- Engine baselines: 0 of 41,503 values changed. Demo bill lock: 1,762 lines identical.
- Strategy tab "Best combined": demo unchanged; R1 up by about 75% (now at the full peak saving; the old figure was the first-year one).
- New baseline `step2` (42,054 values = engine + plan).
- R1 plan (internal summary, details in `private/`): rate change and peak prevention, both no cost. Peak prevention reaches its full saving from the June 2027 bill. Solar not placed (no energy price). Battery not needed (scheduling does it).

**Rules (Felix, Dec 16)**
- "Pays" = payback within 10 years, after the tax credit and CCA where the analyzer models them (solar), and within the equipment's life.
- Equipment without a tax model (PF, battery) is judged on simple payback. An owner that can't use the credit is judged on simple payback.
- If the owner's tax status is unknown, the after-tax payback is used, confidence drops to Medium and the tax status is requested.
- Still a proposal: the $100/yr floor.

## Step 3: goals (`C.GOALS`, `applyGoal`, `C.goalFigure` in `src/strategy_v2.js`)
- **Where the goal comes from:** the customer profile field `goal`, or the goal buttons on the plan panel. The default is "pay less for power".
- **A goal never changes which group a measure is in, or the saving.** It sets the order inside each group, adds one figure per measure and writes the headline.

| Goal | Figure per measure | How |
|---|---|---|
| Pay less for power | $ a year added in the plan | the stack (default order) |
| Costs we can budget | Drop in the highest monthly bill | stack bill periods; adds up to the site's drop |
| Improve the site without capital | Upfront cost to the customer | $0 for performance-based and PPA routes; the headline counts only no-cost measures in full (before any performance fee) and says a PPA saving is shared |
| Keep the operation running | Changes how the site runs, yes or no | peak prevention and load scheduling = yes |
| Add load without a bigger service | Drop in the year's highest demand (kVA/kW) | stack metered peaks; adds up to the site's drop; solar not counted (cloud rule) |
| Emissions / ESG | t CO2e a year avoided | kWh avoided (solar: production) × 0.4303 t/MWh, 02 Method; a prevented spike moves load, so it counts as zero |

- **Documents each goal asks for:**
  - Budget: the retail contract.
  - Running: critical loads and outage history.
  - Add load: the service size and the planned load.
  - Emissions: the target and reporting year.
- **`stackSite` steps** now keep their per-period bills, peaks and kWh (`periods`).
- **Not built:**
  - Backup power sizing for "keep running" (needs the critical-load list; battery sizing is step 6).
  - Bill volatility from retail price swings (needs the retail contract terms).
- **Tested:** existing values unchanged against `step2-rules` (144 new fields only). New baseline `step3`.
- **Old "Ranked opportunities" table:** still there with its 4 priorities. The goals replace it for the plan; remove it once the goals are reviewed.

**Not in step 2 (later steps)**
- Financing terms for PPA / shared savings (step 4).
- Carport, ground-mount and geothermal; EV and monitoring; battery sizing (step 6).
- Branded customer and internal reports (step 7). The panel uses the page's existing styles.
- The contract scanner doesn't read `exit_fee` yet; it is typed in by hand.

## Step 5: missing inputs and sector defaults (`src/strategy_v2.js`, `src/core.js`, plan panel in `src/ui.js`)
**Rule (Felix, Dec 17):** sector defaults carry no numbers. A sector never supplies a kWh, kW, power factor, rate or saving. Option B (numeric sector benchmarks, labelled ASSUMED) waits for a source for the numbers.

- **Input mode per site (`C.inputMode`, `C.INPUT_MODES`).** The plan says what each site's figures rest on.

| Mode | When | What it can't check | Document that unlocks it |
|---|---|---|---|
| 15-minute meter data | interval file (HUF or other export) | nothing from the usage side | none |
| HUF, cumulative meter | HUF with monthly reads only | short spikes, timing of use, battery sizing | none for this meter: 15-minute data doesn't exist; ask the wire owner whether an interval meter can be installed |
| Monthly bills | billing periods typed in or scanned | short spikes, timing of use, battery sizing | the HUF |
| Retail contract only | contract fields or energy price, no usage | every saving | the HUF |
| Nothing yet | none of the above | everything | the HUF, and the contract or an invoice |

- **Customer view:** one "Based on:" line. **Internal view:** also each site's limits and the document that lifts them.
- **Contract only (`verdict.kind = "contract"`):**
  - Shows what the contract states, each item labelled MEASURED: end date, early termination fee, volume band, energy price.
  - Keeps the renewal as an unpriced no-cost action when the fixed price ends within 12 months.
  - Asks for the HUF. Confidence is Low.
  - Never shows a saving or a bill.
  - On the Strategy tab, a project with contracts but no files now reaches the plan instead of "No usage data yet".
- **Fix: sites with no usage data.**
  - Before, they ran through the plan. An empty site was reported as "Rate class: checked", which a "nothing needs fixing" verdict could have repeated.
  - Now they are not analysed, every tool is listed as "not checked", and the headline names them as "not included yet".
  - The combined bill says it covers "the sites with usage data".
- **Sector defaults (`C.SECTORS`, `C.sectorOf`):** the eight sectors from the spec.
  - Each sector sets:
    - `focus`: which tools to chase first. Orders the "not placed yet" list.
    - `check`: what to look for. Internal view only.
    - `ask`: what to request. Added to the customer's next step.
  - Where it is set:
    - The customer type is the profile field `sector`.
    - A site's facility type can name its own sector, and that overrides the customer type. Arena, curling and pool map to recreation; warehouse to warehousing; manufacturing to manufacturing.
    - New facility types: food and beverage, dealership, recreation (other).
  - Tested: a sector changes no saving, group or verdict.
  - Tested: the sector text holds no digits.
- **Tested.**
  - Against `step4-pre`: 64 new plan fields. No existing value moved.
  - Demo bills identical.
  - 579 plan checks pass.
  - The page loads with no errors.
  - New baseline `step5`.
- **Not built:**
  - Reading the contract's notice period. It is still a watch item.
  - Comparing the contract's energy price with the market. That needs a market source.
  - Numeric sector benchmarks (option B).

## Step 6a: battery sizing with a break-even price (`C.batterySizing`, `C.BATTERY_SIZING` in `src/strategy_v2.js`)
**Rule (Felix, Dec 17):** no battery price yet. The battery is sized and given the highest installed price at which it would pay back within the plan's 10 years. The analyzer holds no battery cost.

- **When it runs:** a site with 15-minute data and a demand-billed rate, with no battery configured by hand.
- **Load it sizes on:** what the plan leaves after its other measures, in stack order (rate change, scheduling the spikes, power factor, solar). A battery is never credited with peaks scheduling already removes.
- **Sizes screened:** 5, 10, 20 and 30% of the highest monthly peak on that load (a screen, not a recommendation). For each:
  - **kW:** the largest cut needed in any interval. For kVA rates the reactive power is kept, so it needs a bit more kW than kVA.
  - **kWh:** the worst day's shaved energy ÷ the 85% usable window ÷ √0.88 (discharge loss).
  - **Saving added:** the plan's bills with and without the battery, realistic controller (no foresight). The perfect-foresight upper bound is shown for the best size.
  - **Break-even:** saving added × 10 years, in total and per kWh. "Best" = the highest break-even per kWh.
- **Labels:** ASSUMED, because 88% round-trip efficiency and the 10–95% charge window are the simulator's defaults, not a supplier's figures.
- **Where it shows:**
  - Adds $100 a year or more → "not placed yet" (internal), with the sizing table and "needs an installed battery quote". The quote is ours to get, so it isn't in the customer's next step.
  - Adds less → "doesn't pay", with the reason.
  - It is never placed in group 1 or 2, so the combined saving is unchanged.
- **What changed:**
  - The demo plant and case R1 no longer say "scheduling removes the same peaks for free": after scheduling, a battery could still shave normal peaks. Both now show the sizing (R1: break-even about $93–157 per kWh).
  - Monthly-bill sites say a battery needs 15-minute data. A rate without a demand charge says so.
- **Tests:**
  - Each sized battery, run with perfect foresight on the same post-plan load, reaches its stated shave in every month.
  - Break-even arithmetic, labels, best choice, customer view clean, combined saving unchanged.
  - Snapshot against `step5`: only battery fields changed (the "not needed" line removed, sizing added, 3 coverage texts).
  - New baseline `step6a`.
- **Runtime:** the first plan takes about 1.6 s on the demo (was 0.5 s). Other goals reuse the sizing.
- **Not built:**
  - Backup power (needs the critical-load list).
  - Battery life and degradation (need the supplier's warranty).
  - Battery under the "Keep the operation running" goal.

## Privacy fix (Dec 17)
The solar yield reference (`C.SOLAR_REF`) and the quote cost curve (`C.SOLAR_COST`) named six past customers and their quote files. They are now jobs J1–J6. The key is in `private/cases/case_codes.md`, and the names are in `private/names.txt`, so the build refuses them. No value changed. The three earlier commits on GitHub still contain the names in their history; rewriting that history needs Felix's OK (force push).

## Step 6b: solar sized to the site's own load (`C.solarLoadMatch` in `src/core.js`)
- **When it runs:** no solar design entered, and the site has 15-minute data. It replaces the 30% placeholder. Monthly-data sites keep the 30% rule and say there is no load shape to match.
- **Method:**
  - Production scales with size, so one production run gives every size.
  - Sizes go in 5% steps of the size whose production equals yearly use, up to the 150 kW AC line (149 kW AC × 1.3 DC/AC).
  - The starter is the largest size at which each 5% step still has at least `C.SOLAR_METHOD.loadMatch` (50%) of its added production used on site. Above that, most extra production would be exported, where it earns only the energy price.
- **Labels:** the production shape is the team's monthly yields on a clear-sky day (or an imported hourly file), so the on-site share is ASSUMED. Roof space, shading and structure are not checked.
- **Still a proposal:** the 50% threshold. Felix to confirm.
- **What moved:**
  - Demo plant: 126 → 194 kW DC (the 150 kW AC line).
  - Prairie shop: 10 → 15.5 kW DC.
  - R1: 58 → 87 kW DC (45% of yearly use, 86% used on site).
  - With a retail price on file, the demo paybacks after tax improve (6.1 → 6.0 and 8.9 → 7.5 years), and the demo combined saving rises from $37,006 to $45,424.
  - Only solar values changed (checked key by key).
- **Where it shows:** the internal view has the load match table. The plan says "starter size, matched to the site's own load".
- **Tests:**
  - The starter keeps the threshold on every step up to it, and the next step falls under it.
  - Energy balance holds, and the on-site share never rises with size.
  - Never above 150 kW AC.
  - Internal view only.
  - New baseline `step6b`.
- **Not built:**
  - Sizing to the roof (needs roof area or a design).
  - Choosing the size by best payback (it needs the energy price, which most first assessments don't have).

## Step 6c: planned EV charging and monitoring (`C.evImpact`, `C.EV_WINDOWS` in `src/strategy_v2.js`; site editor in `src/ui.js`)
- **Input:** `site.ev = { count, kw, kwhDay, window: work | overnight, days: weekdays | all }`, entered on the site (Setup & data). Nothing about the chargers is assumed.
- **Method:**
  - The chargers' load is added to the 15-minute load left after the plan's measures, and the bills are run three ways: plan alone, unmanaged charging, load-managed charging.
  - **Unmanaged:** all chargers at full power from the window's start until the day's kWh is in.
  - **Load-managed:** the same energy fitted under the month's existing highest demand. On a day it can't fit, the limit is raised as little as needed, and the plan counts those days.
  - **Value of load management:** the unmanaged cost minus the managed cost. Both deliver the same kWh.
- **Labels:** ASSUMED for the costs and EV peaks (the charging pattern is a model). Today's peak is CALCULATED after the plan's measures.
- **Where it shows:** a "Planned EV charging" section in both views. The internal view adds the pattern note and a warning when unmanaged charging would take an ENMAX site above 150 kVA in two or more months, which ends D300 eligibility (T&C s.4.5). In that case the bills still use D300, so the unmanaged cost is understated, and the warning says so.
- **A rate without a demand charge:** the plan says charging time doesn't change the bill and gives the energy cost.
- **Operations tool (6) coverage:**
  - EV evaluated, or "no planned chargers entered".
  - Import/export monitoring recommended where solar or a battery is in the plan or open (no saving claimed).
  - Maintenance not evaluated.
- **Not in the stack:** planned chargers change no saving or group. They are future load, not a measure on today's bill.
- **Tests:**
  - Unmanaged raises the peak and managed keeps it; value arithmetic; D300 warning internal only.
  - Yearly EV kWh ≈ kWh a day × charging days.
  - No-demand rate wording; labels for every goal.
  - Against `step6b`: only tool 6 coverage wording changed. New baseline `step6c`.
- **Not built:**
  - Charger hardware cost and a load-management system price.
  - Rate re-classification when EV load changes the class (the warning covers the D300 case only).
  - EV for the "add load without a bigger service" goal: the service size isn't on file.


## Step 6d: carport / ground mount, geothermal and CHP screening (`C.screenTool4` in `src/strategy_v2.js`)
- Replaces the single "not screened yet" coverage line for tool 4 with three lines per site that has usage data. No saving is claimed for any of them.
- Carport or ground mount: "worth comparing only if the roof can't hold about X kW DC or won't last the 25-year solar term". X is the plan's solar size (starter or design). Shows the profile's roof age when entered. No roof life is assumed.
- Geothermal: not screened. Needs 12 months of gas bills (heating GJ) and the heating and cooling equipment list; partner study.
- CHP: if the core screened it, says so and that it stays an investigation until gas bills show heat use. Otherwise gives the real reason: no 15-minute data, BC site, no verified tariff, or overnight base load (MEASURED) below `C.CHP.minKw` (ASSUMED).
- These lines appear in the internal view's coverage only.
- Checks: 648 pass. Against `step6c`: only `plan.coverage` entries changed (demo and the private case). Bills identical. Baseline `step6d` saved.
- Open for Felix: geothermal and carport stay qualitative until a partner gives us screening rules we can cite.

## Step 7: branded plan reports (`C.planReport` in `src/strategy_v2.js`; Reports tab in `src/ui.js`)
- `C.planReport(plan, "customer" | "internal", {project, location, brand, date, printbar})` returns a complete HTML file. It's built from the same plan object as `planText`, so the numbers can't drift between the Strategy tab and the reports.
- **Brand:** only the six Solar YYC colours (`C.REPORT_BRAND`), system fonts, no external links or fonts (works offline, prints to PDF from the browser).
- **Customer sections:**
  1. Summary: verdict or goal text; bill today, bill with the plan, saving (each labelled).
  2. Your sites: what each rests on, bill today and with the plan, highest demand today and after.
  3. Changes that cost nothing.
  4. Equipment that pays for itself (cost, payback).
  5. Equipment that doesn't pay, with the reason.
  6. How we'd do it: the plan's order only, no invented durations.
  7. Next steps: the documents we need.
  - The footer explains MEASURED / CALCULATED / ASSUMED.
  - Contract-only and no-data plans show no bill.
- **Internal:** a marked cover, plus confidence, watch, risk, before-quoting and partner lines on every measure, plus an appendix holding the internal part of `planText` verbatim (overlap check, open items, battery and solar sizing, alternatives, sector defaults, six-tool coverage, rules).
- **Reports tab:** "Plan report — customer" and "Plan report — internal" buttons, and a customer preview. They use the goal picked on the Strategy tab and the report branding from Settings.
- The earlier "Customer proposal" and "Technical energy analysis" are unchanged; they still run on the older opportunity list and colours.
- **Checks:** 872 pass, including on the private case, for every goal:
  - brand colours only, no external links;
  - no internal wording in the customer report;
  - every dollar figure labelled;
  - figures identical to the plan;
  - solar not ahead of the no-cost changes;
  - names escaped.
- The plan values are unchanged against `step6d`. Baseline `step7` saved.
- **Open for Felix:**
  - Retire the earlier proposal (off-brand colours, older numbers) once the plan report is reviewed?
  - A logo file, if we want one on the cover. No logo is built in.

## Step 4 (partial): partner co-ownership and our own PPA model (`C.PARTNER_OFFER`, `C.partnerRoute`, `C.PPA_TERMS`, `C.ppaModel` in `src/strategy_v2.js`)
- Felix (Dec 17): "take these numbers for now as they are" and "build your own PPA from that". The partner sometimes does 50/50 co-ownership and sometimes buys the whole system.
- **The offer as quoted:** `C.PARTNER_OFFER.ref` holds the partner's Nov 17 figures unchanged. Other array costs scale linearly; IRR stays as quoted. Internal only, labelled ASSUMED. Two checks are printed with it:
  - its tax credit line is 17% of cost, against the 30% Clean Technology ITC;
  - years 16–25 assume Solar Club rates still hold.
- **Our model, `C.ppaModel({capex, value1, prodKwh, om, terms})`:** 25 years, escalation, credit, CCA and tax rate from 02 Method and defaults. It returns:
  - purchase IRR;
  - 50/50 co-ownership: cash, credit, earnings in years 1–15 and 16–25, and customer and partner IRR;
  - partner buys all: the customer's share of the solar value that gives the partner its target return (25%, from the offer), the partner's year-1 take and the equivalent ¢ per solar kWh. If even 100% doesn't reach the target, it says so.
- It runs on the plan's own solar value, and again with the Solar Club uplift (seasonal HI/LO minus the admin fee) when the site passes the published Solar Club rules.
- **Loan:** off until `PPA_TERMS.loanRate` and `loanYears` are set. The offer's 65% LTV has no rate or term.
- **Back-solve:** the offer's table can't be reproduced with a normal amortizing loan.
  - Its years 16–25 imply a year-1 value of about $13,650 at 2.5% escalation.
  - At that value, years 1–15 bring in about $244,800 before debt.
  - After a $113,750 loan, that can't leave $109,300 per side. Their "earnings" are probably before debt service. Their Excel is needed.
- Without a loan, 50/50 on $175k at that value gives about 19% (customer) and 16% (partner), not 28% and 25%. Their returns come from leverage.
- **Keeping figures current:** `C.RATE_WATCH` lists outside figures, where to check them and the last check. `C.staleRates()` feeds "Figures due for a re-check" in the internal view.
  - Solar Club was re-confirmed on solarclub.ca on 2026-12-17: HI 40.00¢, LO 5.45¢, variable market + 0.67¢, 3% cash back on the HI rate only, small microgen under 150 kW on a bidirectional cumulative meter. The values are unchanged, so `SOLAR_CLUB.version` was not bumped (the Payback Builder needs no update).
  - The FAQ also mentions an extra 2% EV cash back. Not modelled.
  - solarclub.ca is now on the environment's allowed hosts.
- **Open:**
  - the partner's Excel or loan rate and term;
  - Solar YYC's own PPA terms (customer share, term, buyout), which would replace the 25% target;
  - whether partner figures should ever appear in the customer view.

### Update Dec 18: onBuild quotes per site (`C.partnerQuote`, `site.partnerOffers`, `C.partnerLines`)
- Felix: Solar YYC has no PPA; onBuild provides the exact numbers per deal. It's usually 50/50 shared ownership (onBuild keeps more of the savings) or onBuild owns 100% (onBuild keeps more still).
- **Quotes are inputs, not outputs.** The site editor stores both structures in `site.partnerOffers.{coown,owned}`. An entered quote is printed as entered, with its date, reference and the gap to our solar cost.
- **Without a quote:** 50/50 uses the Nov 17 example scaled to cost, marked "placeholder". 100% prints "no onBuild quote for this site yet". Nothing is invented.
- **Our model (`C.ppaModel`) is a cross-check only:** customer and onBuild IRR on the plan's own value, and for 100% the share the customer could keep at onBuild's target (or "can't reach").
- Customer wording is "through our financing partner, who owns the system". onBuild's name and figures stay in the internal view.
- Baseline: `golden_demo_step4c.json`.

## Source watch (`harness/source_watch.js`, `harness/sources.json`, `harness/source_state.json`)
- Felix (Dec 17): "make sure you regularly scan all the pages and sources that we need for our analysis" and "these numbers you need to keep up to date yourself".
- **What it watches:** `sources.json` lists 21 official sources: the ENMAX, FortisAlberta and EPCOR tariff pages; the AUC copies of the ENMAX rate schedule and transmission rider; ATCO's 2026 price schedules and Rider S, plus the dated 2027 files to watch for; Calgary LAF; AESO annual statistics; three Solar Club pages; Red Deer, Lethbridge and Medicine Hat; the CRA Clean Technology ITC page; Ponoka.
- **How a page is compared:** it's reduced to its document links (with their titles) and the figures with units in its text, so timestamps don't count as changes. Files are compared by SHA-256. "Probe" sources are dated files not yet published; the run that first finds them flags them.
- **Reverse check:** every ENMAX document the tool cites must still be listed on enmax.com/tariffs. The 2024 LAF document is kept as history and excluded.
- **Run it:** `node harness/source_watch.js` prints the report and saves the state (`--dry` doesn't save). Exit code 3 means something changed.
- **It changes no figure.** A changed source is opened and read. A figure is updated only from the official document, with its source, effective date and retrieved date, plus a change-log entry and the full tests.
- **Baseline 2026-12-17:** 19 of 21 sources load. The tool's ENMAX figures are the current ones (Oct 1, 2026 schedule = "current distribution tariff"); no 2027 schedule is posted yet; ATCO's Oct 2026 / Jan 2027 Rider S and 2027 price schedules aren't published yet.
- **Not reachable from here:**
  - canada.ca refuses connections from this environment (ITC rate stays as in 02 Method and defaults);
  - ponoka.ca is not on the allowed hosts.
- **Weekly scheduled task:** runs the watch in a fresh session, updates figures that changed from the official documents, tests, pushes, and sends Felix a summary.
