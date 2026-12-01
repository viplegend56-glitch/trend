/* The admin panel's API. Log in with ADMIN_PASSWORD (set in Vercel), then change the site's settings:
   the treasury wallet, TREND's own coin address, TREND's X link, launches on or off, the ad share range, and which coins show on Explore. */
const C = require('./_core.js');
const { HttpError, kv, limit, readJson, needAdmin, passwordOk, sessionCookie, clearCookie, isAddr, xLink, getCfg, saveCfg, envReady, launchReady, hasKv, send } = C;

async function login(req, res) {
  await limit(req, 'login', 10, 900);
  const b = await readJson(req);
  if (!passwordOk(b.password)) throw new HttpError(401, 'Wrong password.');
  send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie() });
}
async function logout(req, res) { send(res, 200, { ok: true }, { 'Set-Cookie': clearCookie() }); }

async function launched() {
  return C.listCoins();
}
async function state(req) {
  needAdmin(req);
  let site = null;
  try { site = await C.stampApi(req); } catch {}
  const cfg = await getCfg();
  /* TREND's coin saved before its name or picture could be found: look again, and keep what's found */
  if (cfg.reachCoin && !(cfg.reachInfo && cfg.reachInfo.image)) { try { const i = C.cleanInfo(await lookup(cfg.reachCoin)); if (i && (!cfg.reachInfo || i.image)) { cfg.reachInfo = i; await saveCfg(cfg); } } catch {} }
  let pub = null;
  try { pub = await C.siteUrl(); } catch {}
  return { cfg, env: envReady(), launchReady: launchReady(cfg), launched: await launched(), api: site, site: pub };
}

async function save(req) {
  needAdmin(req);
  const b = await readJson(req), cfg = await getCfg();
  if ('treasury' in b) { if (b.treasury && !isAddr(b.treasury)) throw new HttpError(400, 'That treasury wallet isn’t a Solana address.'); cfg.treasury = b.treasury || null; }
  if ('reachCoin' in b) { if (b.reachCoin && !isAddr(b.reachCoin)) throw new HttpError(400, 'That isn’t a Solana contract address.'); cfg.reachCoin = b.reachCoin || null; cfg.reachInfo = cfg.reachCoin ? C.cleanInfo(await lookup(cfg.reachCoin)) : null; }
  if ('x' in b) { const v = b.x ? xLink(String(b.x)) : null; if (b.x && !v) throw new HttpError(400, 'That isn’t an X profile. Paste the link, like https://x.com/name, or the @name.'); cfg.x = v; }
  if ('launchEnabled' in b) cfg.launchEnabled = b.launchEnabled === true;
  if (b.adShare) {
    const n = k => Math.round(Number(b.adShare[k]));
    const s = { min: n('min'), max: n('max'), step: n('step'), default: n('default') };
    if (![s.min, s.max, s.step, s.default].every(Number.isFinite) || s.min < 1 || s.max > 100 || s.min > s.max || s.step < 1 || s.step > 50) throw new HttpError(400, 'The ad share needs a minimum from 1 to 100, a maximum at or above it, and a step from 1 to 50.');
    if (s.default < s.min || s.default > s.max || (s.default - s.min) % s.step) throw new HttpError(400, 'The default ad share has to be one of the steps between the minimum and maximum.');
    if ((s.max - s.min) % s.step) throw new HttpError(400, 'The steps have to land on the maximum.');
    cfg.adShare = s;
  }
  if ('tipSol' in b) { const t = Number(b.tipSol); if (!Number.isFinite(t) || t < 0.0001 || t > 0.05) throw new HttpError(400, 'Use a Jito tip from 0.0001 to 0.05 SOL.'); cfg.tipSol = t; }
  if (cfg.launchEnabled && !cfg.treasury) throw new HttpError(400, 'Set the treasury wallet before turning launches on. The ad share is paid to it.');
  await saveCfg(cfg);
  return { cfg, launchReady: launchReady(cfg) };
}

/* name, ticker and picture for a contract address: from the site's own launches, DexScreener, or the chain itself */
const lookup = mint => C.coinInfo(mint);
async function find(req, res, q) {
  needAdmin(req);
  if (!isAddr(q.mint)) throw new HttpError(400, 'That isn’t a Solana contract address.');
  return { found: await lookup(q.mint) };
}
async function coin(req) {
  needAdmin(req);
  const b = await readJson(req), cfg = await getCfg();
  if (!isAddr(b.mint)) throw new HttpError(400, 'That isn’t a Solana contract address.');
  const hid = new Set(cfg.hidden);
  if (b.op === 'hide') hid.add(b.mint);
  else if (b.op === 'show') hid.delete(b.mint);
  else if (b.op === 'remove') cfg.coins = cfg.coins.filter(c => c.mint !== b.mint);
  else if (b.op === 'add') {
    if (cfg.coins.some(c => c.mint === b.mint)) throw new HttpError(400, 'That coin is already on Explore.');
    const f = (await lookup(b.mint)) || {};
    const name = String(b.name || f.name || '').trim().slice(0, 32), ticker = String(b.ticker || f.ticker || '').replace(/^\$/, '').trim().slice(0, 10).toUpperCase();
    if (!name || !ticker) throw new HttpError(400, 'Couldn’t find this coin’s name from its address yet. Type its name and ticker.');
    cfg.coins.unshift({ mint: b.mint, id: b.mint, name, ticker, image: f.image || null, launched: new Date().toISOString().slice(0, 10) });
    hid.delete(b.mint);
  } else throw new HttpError(400, 'Unknown change.');
  cfg.hidden = [...hid];
  await saveCfg(cfg);
  return { cfg };
}

module.exports = C.handler({ 'POST login': login, 'POST logout': logout, 'GET state': state, 'POST save': save, 'GET find': find, 'POST coin': coin });
