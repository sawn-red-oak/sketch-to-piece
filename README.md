# Sketch to piece

A phone web app: photograph a sketch of a bottle, jar, can or column; Claude reads it; the page
builds the piece as it would be turned and carved on a 4th-axis CNC (red oak, 90° V engraving,
ebonized), checks it can be machined, prices it, and lets a friend order it.

## How it fits together
- `public/` the page. `engine.js` does all the geometry, checks and pricing in the browser
  (a port of the Rhino-side `rotary.py`); `app.js` is the page and 3D viewer (three.js from jsdelivr).
- `src/worker.js` a Cloudflare Worker: serves the page, sends sketches to Claude with your API key
  (kept as a Cloudflare secret), checks invite codes and a daily limit per code, and stores orders.
- `wrangler.toml` Cloudflare settings. `MODEL` and `DAILY_LIMIT` are plain settings here.

## Deploy
Double-click `deploy.bat`. It signs you in to Cloudflare in the browser, creates the order storage
once, publishes, and asks you to type three secrets into its window:
- `ANTHROPIC_API_KEY` from console.anthropic.com (each sketch read is billed there)
- `INVITE_CODES` e.g. `oak-sam,oak-jo` (one per friend, so you can see who ordered and switch one off)
- `ADMIN_CODE` yours, for the Orders view

Run it again after any change to publish the new version.

## Sharing
Send each friend `https://<your-site>/?code=their-code`. The page remembers the code.
Orders: open `https://<your-site>/#orders` and enter your admin code. Each order has the sketch,
the customer's name and contact, the price shown to them, the checks, and the spec (Copy spec)
to rebuild the piece in Rhino with `rotary.py`.

## Prices
Edit `CFG.quote` at the top of `public/engine.js` (shop rate, wood price, roughing rate, feeds,
finish price), then deploy again.

## Rhino side
`rhino/rotary.py` and `rhino/column.py` are the original generators (numpy + rhino3dm) for the lineup and the V-bit spiral column.
