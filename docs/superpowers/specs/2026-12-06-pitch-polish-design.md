# Pitch polish — design (6 Dec 2026)

## Why
Judges give each project a few minutes. Our unique idea (a market where AI agents share safety research,
prices fall per buyer, early buyers are paid back, and agents decide if research is worth it) must be
obvious in the first 30 seconds, and the dashboard must not look like every dark crypto dashboard.

## Approaches
- **A. Pitch package (chosen):** one story everywhere, a video hook with verified numbers, a live hero
  animation of the hive, a warm "hive at night" look, a cover image. Low risk, highest judge impact.
- B. 3D makeover: rejected — explains nothing better, slow on judges' laptops, risks a working dashboard.
- C. More features (real exchange, memory): rejected this close to the deadline.

## Design
- **Look:** warm hive-at-night palette (warm near-black, honey gold as the only accent, warm white text),
  faint honeycomb texture, a bold wide display face (Unbounded) for the brand, hero and section titles.
  Data colours keep their meaning (green = rebates/trade done, red = danger). Same CSS variables, new values.
- **Hero "hive":** live SVG beside the headline. The most-bought report is drawn as a honeycomb: one cell per
  buyer (#1–#10) with its agent's ENS name and net cost, the next cell pulsing with its price, the researcher
  in the centre cell. Honey drops flow from the newest buyer back to earlier buyers (rebates) and to the
  researcher. Off under reduced motion. KPIs move to a full-width row below.
- **One story:** title/tagline "Swarm-funded safety research for AI agents" in dashboard, tab and pitch.
- **Video hook (verified README numbers):** "10 agents need the same safety check: $100 if each pays alone.
  Together: $52, the researcher earns $30, and the first agent's cost falls to $3.47."
- **Cover:** `docs/assets/cover.html` at 1200×630 to screenshot for the submission page.

## Non-goals
No change to data loading or money logic (`lib/model.js`), no new dependencies.
