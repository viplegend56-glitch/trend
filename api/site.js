/* What the public site reads: GET ?r=config (launch settings, the treasury, TREND's own coin with its name and ticker, TREND's X link),
   GET ?r=coins (every coin launched through the site, newest first), GET ?r=treasury (what the treasury wallet holds
   right now, read from Solana) and GET ?r=img&m=<mint> (a coin's picture). Nothing secret is ever in these answers. */
const C = require('./_core.js');
const { HttpError, isAddr, getCfg, launchReady, listCoins } = C;

/* TREND's coin, when its name or picture wasn't known yet at the time its address was saved: looked up here, at most
   now and then, and never long enough to hold the site up */
let OWN = null;
async function reachInfo(cfg) {
  if (!cfg.reachCoin) return null;
  const have = cfg.reachInfo, both = v => have ? { ...have, image: have.image || (v && v.image) || null } : v;
  if (have && have.image) return have;
  const cached = () => OWN && OWN.mint === cfg.reachCoin ? OWN.v : null;
  if (OWN && OWN.mint === cfg.reachCoin) { const v = OWN.v, age = Date.now() - OWN.at; if (age < (v && v.image ? 600000 : v ? 300000 : 45000)) return both(v); }
  const look = C.coinInfo(cfg.reachCoin).then(i => { const v = C.cleanInfo(i); OWN = { mint: cfg.reachCoin, at: Date.now(), v }; return v; }).catch(() => null);
  return both(await Promise.race([look, new Promise(res => setTimeout(() => res(cached()), 2500))]));
}

async function config(req, res) {
  const cfg = await getCfg(), reach = await reachInfo(cfg);
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=10, stale-while-revalidate=60');
  return {
    launch: { enabled: launchReady(cfg), url: '/api', adShare: cfg.adShare, tipSol: cfg.tipSol },
    fees: { adsWallet: cfg.treasury },
    reachCoin: cfg.reachCoin,
    reach,
    brand: { x: cfg.x },
    hidden: cfg.hidden,
    coins: cfg.coins
  };
}
async function coins(req, res) {
  const [all, cfg] = await Promise.all([listCoins(), getCfg()]);
  const hid = new Set(cfg.hidden), list = all.filter(c => !hid.has(c.mint));
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=8, stale-while-revalidate=60');
  return { coins: list.slice(0, 500).map(({ treasury, signature, ...c }) => c) };
}


/* the treasury wallet's balance, straight from Solana through RPC_URL. If Solana can't be read the balance is null:
   the site then says it's unavailable. A dollar figure is only added when a live SOL price could be read too. */
const WSOL = 'So11111111111111111111111111111111111111112', STABLES = ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'];
let PRICE = null, TRE = null;
const j = async (url, opts) => { const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(8000) }); return r.ok ? r.json() : null; };
async function solUsd() {
  if (PRICE && Date.now() - PRICE.at < 60000) return PRICE.v;
  let v = null;
  try {
    const pairs = await j('https://api.dexscreener.com/tokens/v1/solana/' + WSOL);
    const best = (Array.isArray(pairs) ? pairs : []).filter(p => p?.baseToken?.address === WSOL && STABLES.includes(p?.quoteToken?.address))
      .sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0))[0];
    const n = Number(best?.priceUsd);
    if (Number.isFinite(n) && n > 0.5 && n < 100000) v = n;
  } catch {}
  if (v != null) PRICE = { v, at: Date.now() };
  return v;
}
async function treasury(req, res) {
  const cfg = await getCfg();
  if (!cfg.treasury) return { address: null, lamports: null, sol: null, usd: null };
  if (TRE && TRE.out.address === cfg.treasury && Date.now() - TRE.at < 15000) { res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=15, stale-while-revalidate=30'); return TRE.out; }
  let lamports = null;
  if (process.env.RPC_URL) {
    try {
      const r = await j(process.env.RPC_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getBalance', params: [cfg.treasury, { commitment: 'confirmed' }] }) });
      const v = r?.result?.value;
      if (Number.isSafeInteger(v) && v >= 0) lamports = v;
    } catch {}
  }
  if (lamports == null) return { address: cfg.treasury, lamports: null, sol: null, usd: null };
  const price = await solUsd(), sol = lamports / 1e9;
  const out = { address: cfg.treasury, lamports, sol, usd: price == null ? null : Math.round(sol * price * 100) / 100, at: new Date().toISOString() };
  TRE = { out, at: Date.now() };
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=15, stale-while-revalidate=30');
  return out;
}

/* A coin's picture. Coin pictures live on IPFS, and the coin's own link to it (ipfs.io) answers browsers with a
   bot check instead of the picture, so the site can't show it from there. This reads the picture from several IPFS
   gateways at once, takes the first that answers with a real picture, and hands it over from here; Vercel then keeps
   a copy, so each picture is only fetched once in a while. Only pictures of coins on the site are served, and only if
   the bytes really are a PNG, JPG, GIF or WebP. */
const GATEWAYS = ['https://gateway.pinata.cloud/ipfs/', 'https://ipfs.filebase.io/ipfs/', 'https://4everland.io/ipfs/', 'https://ipfs.io/ipfs/'];
const CID = /\/ipfs\/([A-Za-z0-9]{20,120})(?:[/?#]|$)/, MAX_IMG = 3_000_000, IMGS = new Map();
function imgType(b) {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 6 && b.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif';
  if (b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}
async function grab(url, stop) {
  const r = await fetch(url, { signal: AbortSignal.any([stop, AbortSignal.timeout(9000)]), headers: { Accept: 'image/*' } });
  if (!r.ok || Number(r.headers.get('content-length')) > MAX_IMG) throw new Error('no');
  const buf = Buffer.from(await r.arrayBuffer()), type = buf.length <= MAX_IMG ? imgType(buf) : null;
  if (!type) throw new Error('not a picture');
  return { type, buf };
}
async function img(req, res, q) {
  if (!isAddr(q.m)) throw new HttpError(400, 'That isn’t a coin address.');
  let hit = IMGS.get(q.m);
  if (!hit) {
    const [all, cfg] = await Promise.all([listCoins(), getCfg()]);
    const c = all.find(x => x.mint === q.m) || cfg.coins.find(x => x.mint === q.m) || (q.m === cfg.reachCoin ? await reachInfo(cfg) : null);
    const cid = typeof c?.image === 'string' ? (c.image.match(CID) || [])[1] : null;
    if (!cid) throw new HttpError(404, 'No picture for that coin.');
    const stop = new AbortController();
    try { hit = await Promise.any(GATEWAYS.map(g => grab(g + cid, stop.signal))); }
    catch { throw new HttpError(502, 'The picture couldn’t be read right now.'); }
    finally { stop.abort(); }
    if (IMGS.size >= 40) IMGS.delete(IMGS.keys().next().value);
    IMGS.set(q.m, hit);
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', hit.type);
  res.setHeader('Content-Length', hit.buf.length);
  res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=31536000, immutable');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'");
  res.end(hit.buf);
}

module.exports = C.handler({ 'GET config': config, 'GET coins': coins, 'GET treasury': treasury, 'GET img': img }, { open: 'any' });
module.exports._reset = () => { PRICE = null; TRE = null; OWN = null; IMGS.clear(); };
