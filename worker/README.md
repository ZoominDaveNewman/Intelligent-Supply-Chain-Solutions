# Ticker lookup worker

Powers "Add a public company by ticker". Browsers can't call SEC EDGAR directly, so this
small Cloudflare Worker (free plan) fetches the filing data and returns the ratios.

Deploy (one time, about 10 minutes):
1. Create a free Cloudflare account, then `npm install -g wrangler` and `wrangler login`.
2. From this folder: `wrangler deploy`
3. Put the worker URL into `site/config.js` as `tickerApi`.

Optional settings (Cloudflare dashboard → Worker → Settings → Variables):
`SEC_USER_AGENT` (SEC contact) and `ALLOWED_ORIGIN` (your tool's address, e.g. https://benchmark.iscs.ai).
