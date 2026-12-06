// Settings filled in at launch (step 4). Everything else works without them.
export const CONFIG = {
  // Where sign-ups and activity are sent. Any form service that accepts a JSON POST
  // and emails it on works (e.g. Formspree "https://formspree.io/f/xxxx" or Web3Forms).
  // Empty = sign-ups are not sent anywhere (preview mode).
  leadEndpoint: "",
  // Extra fields some form services need (e.g. Web3Forms access_key). Merged into every POST.
  leadExtra: {},
  // Ticker lookup service (worker/ticker-worker.js deployed to Cloudflare Workers).
  // Empty = the "add by ticker" box explains it is coming soon.
  tickerApi: "",
  // Links back to the ISCS website.
  siteUrl: "https://iscs.ai",
  contactUrl: "https://iscs.ai/contact",
  contactEmail: "Dnewman@iscs.ai",
  dataUrl: "data/benchmark.json",
  // Code David gives after a discovery call so a returning visitor can run the tool again.
  // Change it anytime to stop old codes working.
  rerunCode: "ISCS-CALL",
  // Owner link: open the tool with ?owner=<key> once on a device to skip the sign-up there for good.
  // Only a SHA-256 hash of the key is kept here (the repo is public). To change the key, put a new hash here.
  ownerKeyHash: "acfe8c56f67e38344a66e8972adc67e8299aecd1b0e40c7d9f708c2c4969433c",
};
