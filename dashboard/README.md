# dashboard/ — Member C

The **live demo URL** the ENS prize requires, and what judges look at during the video.

## What's here
| File | Status | What it does |
|---|---|---|
| `index.html` | ✅ | Hero + KPIs, decision pipeline, reports with price-curve charts, live HCS feed, ENS agent cards |
| `app.js` | ✅ | Fetches live data (mirror node: contract logs + HCS; Sepolia: ENS), verifies HCS signatures, renders every 10 s |
| `lib/model.js` | ✅ tested | Pure money logic: reports, rebates, net cost, economics, HCS decoding, HTML escaping |
| `test/model.test.js` | ✅ | Reproduces the README's 10-buyer numbers; run `npm test --prefix dashboard` |
| `styles.css` | ✅ | Dark, projector-first; respects reduced motion |
| `config.js` | (gen) | Written by Member A's deploy scripts; ENS names updated by B's `setup-ens` |

Spec: [`docs/specs/dashboard-live-data.md`](../docs/specs/dashboard-live-data.md).
Trust rules: the HCS topic is open to anyone, so feed entries show **signed / unverified**, risk labels are only
taken from the report's own researcher, and an address is shown by ENS name only when ENS confirms it.

## Run locally
```bash
npx serve dashboard          # open http://localhost:3000 (any static server works; needs http, not file://)
```

## Deploy (task C3)
Any static host works: drag the folder into Netlify, `npx vercel dashboard`, or GitHub Pages.
Put the URL in the README and the ETHGlobal submission.

## Rules
- No mocked numbers in the final version. If data isn't there yet, show "waiting for on-chain data".
- Amounts from the contract are tinybars: divide by 1e8 for HBAR.
