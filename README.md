# TREND

The website for TREND, a Solana launchpad where a share of each coin's trading fees pays for that coin's ads on the biggest social platforms, and every ad that runs gets a public link.

The pages are plain files that GitHub Pages serves at reachlaunch.xyz. A small server in the `api` folder runs on Vercel: it launches coins on pump.fun and runs the admin panel. Nothing on the live site is made up. Explore lists coins launched on the site, TREND's own coin once you paste its contract address, and any coin you add from the admin panel.

## What's in here

Keep every file where it is: the pages look for their fonts, logos and settings right next to `index.html`, and the server code lives in the `api` folder.

| File | What it is |
| --- | --- |
| `index.html` | The whole site: the home page, the Launch page, the Explore page and the coin pages |
| `admin.html` | The admin panel: the treasury wallet, launches on or off, TREND's own coin, TREND's X link and what shows on Explore |
| `api/launch.js` | Launches a coin: uploads its image, builds the launch for the creator's wallet to sign, and sends it |
| `api/site.js` | What the public pages read: the launch settings, every coin launched on the site, and coin pictures |
| `api/admin.js` | The admin panel's log in and settings |
| `api/_core.js`, `api/_pump.js`, `api/_libs.js` | Shared server code. `_libs.js` is the Solana and pump.fun code from the pump launcher extension |
| `vercel.json`, `package.json` | Vercel's settings for the site. There's nothing to install. Saves to `data/` don't trigger a new deploy |
| `data/reach.json` | Made by the site itself the first time you save in the admin panel: your settings and every coin launched on the site. Don't edit it by hand |
| `reach.config.json` | Your links, the platforms, automation switches and ads |
| `wallet-phantom.svg`, `wallet-metamask.svg`, `wallet-solflare.svg` | The wallet logos in the Connect wallet list |
| `youtube.png`, `tiktok.png`, `instagram.png`, `x.png`, `facebook.png`, `snapchat.png`, `reddit.png`, `telegram.png` | The eight platform logos |
| `dmsans.woff`, `dmmono.woff` | The fonts (free under the OFL licence in `OFL-DMSans.txt` and `OFL-DMMono.txt`) |
| `favicon.svg`, `apple-touch-icon.png` | The TREND logo: the browser tab icon (also the logo in the top bar) and the phone home-screen icon |
| `og.png` | The picture shown when someone shares the site |
| `CNAME` | The site's domain, `reachlaunch.xyz`. The server reads it to know the site's address |
| `.nojekyll` | Tells GitHub Pages to serve the files exactly as they are |

## The pages

| Page | Address | What's on it |
| --- | --- | --- |
| Home | `/` | The headline, two buttons, the glowing TREND mark with the platform logos around it, TREND's coin with a Copy CA button (once its address is set), with the one-line footer just below the first screen |
| Launch | `/#launch` | The launch form on the left. On the right, a preview of the coin (its picture, ticker and name) with the **Connect wallet** button, and a **Where creator fees go** bar |
| Explore | `/#explore` | Every coin, one card each, with live market cap, 24h change and 24h volume. TREND's own coin is pinned first |
| A coin | `/#coin-ID` | One coin's links, contract address, fee split and its ads |
| Admin | `/admin.html` | The admin panel. Not linked from the site and hidden from search engines |

On a phone, a tab bar at the bottom of the screen switches between Home, Explore and Launch.

## Put it online (once)

GitHub Pages serves the pages. Vercel runs the server in `api` (launches and the admin panel). Both use the same repository. Menu names on these sites change now and then, so a label may differ slightly.

1. **Make the repository.** On GitHub, make a new repository for TREND. Open **Add file**, **Upload files**, and drag in every file plus the `api` folder itself (drag the folder, not the files inside it, so GitHub keeps them in `api/`). Commit.
2. **Turn on GitHub Pages.** In the repository open **Settings**, **Pages**. Under **Build and deployment** pick **Deploy from a branch**, the `main` branch and `/ (root)`, then **Save**.
3. **Make the Vercel project.** On <https://vercel.com>, click **Add New**, **Project**, and import the same repository. Leave the framework as **Other** and every build setting empty. Click **Deploy**.
4. **Make a GitHub token.** On GitHub: your picture, **Settings**, **Developer settings**, **Personal access tokens**, **Fine-grained tokens**, **Generate new token**. Name it `TREND`. **Repository access**: Only select repositories, this repository. **Repository permissions**: **Contents**, Read and write. Generate and copy it. The server saves its settings and launched coins in `data/reach.json` in the repository with it.
5. **Add the secrets.** In the Vercel project open **Settings**, **Environment Variables**, and add:

   | Name | What to put |
   | --- | --- |
   | `ADMIN_PASSWORD` | A long password for the admin panel. Only you should know it |
   | `GITHUB_TOKEN` | The token from step 4 |
   | `RPC_URL` | Your Solana mainnet RPC link, with its key in it (for Helius it looks like `https://mainnet.helius-rpc.com/?api-key=...`) |
   | `PINATA_JWT` | The JWT of a Pinata API key that can upload files (from <https://app.pinata.cloud>, **API Keys**) |
   | `SESSION_SECRET` | Optional. Any random text of 16 characters or more. Changing it logs the admin out everywhere |
   | `GITHUB_REPO` | Only if the Setup list asks for it: the repository as `owner/name` |

   If you'd rather keep the data out of the repository, connect Upstash (Redis) from the project's **Storage** tab instead; the server uses it when it's there.

6. **Redeploy** so the new settings take effect: **Deployments**, the newest one, the **…** menu, **Redeploy**.
7. **Open the admin panel** at your Vercel address (it opens straight to the admin panel) and log in with `ADMIN_PASSWORD`. Logging in also writes the server's address into `data/reach.json`, which is how the pages on GitHub Pages find the server. The **Setup** list shows a green **Done** next to each piece that's in place, and says how to fix anything missing.
8. **Set the treasury and turn launches on** in the admin panel (see below).

Keep these secrets in Vercel only. Never put them in a file, in the page, or in a chat.

### Your domain: reachlaunch.xyz

1. In the repository open **Settings**, **Pages**, type `reachlaunch.xyz` under **Custom domain** and **Save**.
2. At Porkbun, open **Domain Management**, then the domain's **DNS** records. Delete any record that points to `pixie.porkbun.com` (Porkbun's parking page). Then add:

   | Type | Host | Answer |
   | --- | --- | --- |
   | `A` | leave empty | `185.199.108.153` |
   | `A` | leave empty | `185.199.109.153` |
   | `A` | leave empty | `185.199.110.153` |
   | `A` | leave empty | `185.199.111.153` |
   | `CNAME` | `www` | `viplegend56-glitch.github.io` |

3. Back on the **Pages** settings, click **Check again** until the DNS check passes, then tick **Enforce HTTPS**. A brand-new domain can take up to an hour before the check passes.
4. The `CNAME` file in this folder holds `reachlaunch.xyz`. GitHub Pages uses it for the domain, and the server reads it too, so it accepts launches from the site at that address with and without `www`, and the admin panel's **Open the site** link goes there. If the domain ever changes, change that file (setting `SITE_URL` in Vercel to the new address does the same) and the two `reachlaunch.xyz` lines at the top of `index.html`.

The Vercel address opens the admin panel; the pages there (`/index.html`) work for checking things too.

To update the site later, upload the changed files to the repository the same way. GitHub Pages and Vercel put each commit live in about a minute.

## The admin panel

Open `/admin.html` and log in with `ADMIN_PASSWORD`. You stay logged in on that browser for 12 hours. **Log out** ends it. After 10 log-in tries from one place within 15 minutes, it makes you wait.

- **Setup.** Shows whether storage (your GitHub repository), the Solana RPC, image uploads, the treasury and launches are ready.
- **Launches.** The **treasury wallet** gets every coin's ad share. **Launches on** opens launching on the site; it can't be turned on without a treasury. **Ad share** sets the slider's range: lowest, highest, step and where it starts (it ships fixed at 100%: lowest, highest and start all 100). **Jito tip** is what each launch pays to go out as one bundle (0.003 SOL to start).
- **TREND's coin.** Paste the contract address once the coin is live. Only the address is needed: the name, ticker and picture are found from it. It goes first on Explore, and on the front page, under the two buttons, as a glass bar with its own picture, ticker, name and shortened address, a **Copy CA** button and a **Chart** button (its DexScreener page). If the ticker and name are too long to fit next to the address, the address is left out of the bar; **Copy CA** still copies it. Its market cap, 24h change and volume fill in once DexScreener lists it. **Clear** takes it off.
- **TREND on X.** Paste TREND's X profile (a link or the @name). The site then shows an X link in its top bar and footer. **Clear** takes it off.
- **Explore.** Coins launched on the site show up by themselves. **Hide** takes one off Explore and **Show again** puts it back. You can also add a coin that launched somewhere else by its contract address; if DexScreener doesn't know it yet, type its name and ticker. **Remove** (two clicks) deletes a coin you added.

Changes show on the site within a minute.

## Launching (real launches on pump.fun)

This is the launch method from the pump launcher extension, moved onto the server. The creator signs in their own wallet. Nobody's private key ever touches the site or the server.

What happens when someone presses Launch:

1. The server puts the coin's image and details on IPFS through Pinata, and builds the launch with pump.fun's own program code: the create transaction (with the dev buy, if there is one), and the fee split.
2. It runs both through a dry run on Solana first. If the wallet is short on SOL, or pump.fun would refuse, the creator is told why and nothing is sent.
3. The creator's wallet shows the launch and they approve it, both transactions in one approval where the wallet can.
4. The server checks that what came back signed is exactly what it built, adds the new coin's own signature, and sends everything to Jito as one bundle. A bundle lands all together or not at all, so a coin never goes live without its fee split.
5. Once Solana confirms it, the coin is on Explore and the page says it's live, with links to pump.fun, its TREND page and the transaction.

### The fee split

Every coin sends 100% of its creator fees to your treasury wallet through pump.fun's fee sharing, set up in the same bundle as the launch, and the treasury spends them on that coin's ads. (The admin panel can still open a range instead, which brings the slider back on the launch form.) The treasury claims its share on pump.fun, logged in with the treasury wallet.

Two things pump.fun decides, not TREND:

- **The creator can change the split later.** pump.fun gives the coin's creator control of its fee sharing, so a creator could edit it on pump.fun after launch. The site sets it correctly at launch but can't lock it.
- **No "rest to holders" option.** pump.fun's holder rewards can't be combined with fee sharing to the treasury, so the part that isn't for ads always goes to the creator.

### What a launch costs the creator

The dev buy (if any), the Jito tip, Solana's network fees and the rent for the coin's accounts. Without a dev buy that's roughly 0.03 SOL plus the tip. The dry run checks the wallet has enough before anything is signed.

### What everyone can see about a launch

A launch is two transactions sent together as one Jito bundle, both signed only by the creator's wallet: the first creates the coin and does the dev buy, the second sets the fee split and pays the Jito tip. Trading terminals show that as a "Jito bundle" with 2 transactions. It isn't bundled wallets.

- Nothing on-chain names the site. The coin's info says it was created on pump.fun.
- The coin's address is random, where coins made on pump.fun's own page have addresses ending in `pump`.
- Bots read every new pump.fun coin off the chain the moment it lands and buy the ones that pass their filters, sometimes in the same block. Terminals count a wallet that buys in the launch block as a "bundler", so a coin can show bundlers the creator had nothing to do with.
- The dev buy is in the first transaction, so nothing can buy ahead of it.

### Coin pictures

A coin's picture is stored on IPFS, and the address the coin carries for it (`ipfs.io`) answers browsers with a bot check instead of the picture. So the site asks TREND's server for it (`/api/site?r=img&m=<coin address>`). The server reads the picture from several IPFS gateways, checks it really is a PNG, JPG, GIF or WebP, and hands it over. It only serves pictures of coins that are on the site. If the server can't be reached the site tries the gateways itself, and if none has the picture the coin shows a drawn tile instead of a broken image.

## The home page

The top of the page is the headline, a **Launch a coin** button and an **Explore coins** button, next to the TREND mark glowing inside two thin rings. The eight platform logos sit on white tiles around the outer ring, which turns slowly; the logos always stay upright.

Behind every page, the flowing lines slowly wave and the specks float upward and twinkle. It's drawn live over the same picture, starting from exactly how the still picture looks. It pauses when the tab is hidden, and anyone with reduced motion turned on gets the still picture instead.

The explanations are pages of their own, opened from the tabs in the top bar: **How it works** (`#how`) and **Treasury** (`#treasury`). Links to pages that are gone (`#costs`, `#faq`, `#compare`, `#anatomy`, `#lineup`) open How it works. On a narrow screen the top bar has no room for them, so each of these pages has its own row of links and the phone's bottom bar has **Learn**.

- **How it works** is one short page. It opens with "Most coins never leave crypto twitter. TREND takes yours to the rest of the internet." Then a card says the coin's picture is used to make all of its advertisements ("Your picture makes the ads."). Under it, the marketing card says 100% of creator fees are used for advertising and marketing, to expand every coin on the biggest platforms in the world, with the eight platform logos. Three short steps follow: Launch, Trade, Reach ("The treasury automatically spends them on advertising and marketing for your coin"), and a **Launch a coin** button.
- **Treasury** is a single card (see below).

### The Launch page

The form is on the left. On the right is a **Preview** card that shows the coin's picture, ticker and name as they're typed. The picture is a "?" until one is chosen. The **Connect wallet** button (later **Launch $TICKER**) is in that card.

Under it, **Where creator fees go** is one bar with a line under it: a dot, "Advertising and marketing" and 100%. With the ad share fixed at 100% the bar is full. If you open a range in the admin panel, a Fees box with a slider appears in the form and the bar follows it.

### The Treasury tab

One card with three things:

- **Balance.** What the treasury wallet holds right now, read live from Solana by the server (`/api/site?r=treasury`, through `RPC_URL`). A dollar figure is added when a live SOL price can be read. If Solana can't be read it says **Unavailable**. It never shows a remembered or made-up number.
- **Spent on ads.** The total of the `cost` of every ad listed in `reach.config.json` (see `ads` below), and how many ads that is. With no ads it reads "$0, No ads yet". Only write a `cost` you really paid.
- **Wallet.** The full address, a Copy button and a Solscan link. Before a treasury wallet is set in the admin panel it reads "Not set yet".

Nowhere else names the wallet. Two places say the creator fees go to "the TREND treasury" and link to the Treasury page: How it works step 2, and every launched coin's page.

## Explore's filters

- **Bonding** shows coins still on pump.fun's bonding curve. **Graduated** shows coins that trade on a DEX. DexScreener says which.
- **MC** orders by market cap and is where the page starts. Coins with no market cap yet go last, newest first. TREND's coin stays pinned on top in every order.
- Sample mode has no Bonding / Graduated filter, because sample coins have no market data.

## Connect wallet

The top bar has a wallet button on every page, and the Launch page's button says **Connect wallet** until one is connected. Both open a list with Phantom, MetaMask and Solflare:

- On a computer, an installed wallet shows **Detected** and connects with one click. One that isn't installed shows **Install** and opens its download page.
- On a phone, each one shows **Open in app**, which opens the site inside that wallet's own browser.

Once connected, the top bar shows the wallet's icon and a short address. Clicking it opens a menu with the full address, **Copy** and **Log out**. The pill and Log out have white words on glass and turn white when hovered. The wallet reconnects by itself when the visitor comes back.

What a visitor types on the Launch page stays on their device until they press Launch.

## See it with sample data

Add `#demo` to the end of the address. Explore opens with three made-up coins under a "Sample data" bar, and their pages show made-up ads tagged **Sample**. The "Show the real site" button goes back.

## Platform logos

`youtube.png`, `tiktok.png`, `instagram.png` and `x.png` sit next to `index.html`. To swap one, replace the file and keep the name (`.png` or `.svg`). A platform with no file shows its name instead.

Logos are the platforms' trademarks, and each platform decides how they may be used:

- YouTube: <https://www.youtube.com/howyoutubeworks/resources/brand-resources/>
- TikTok: <https://developers.tiktok.com/doc/getting-started-design-guidelines>
- Instagram: <https://www.meta.com/brand/resources/instagram/instagram-brand/>
- X: <https://about.x.com/en/who-we-are/brand-toolkit>

## Editing `reach.config.json`

Launch settings, the treasury, TREND's coin and Explore are set in the admin panel. The rest is in this file: edit it on GitHub (open it, click the pencil, commit).

### `brand`

Your X and Telegram, shown in the footer. Use a handle or a full link. Leave `null` to hide. The X link set in the admin panel wins over this one and also shows in the top bar.

### `wording`

`platformsLine` and `platformsHeading` aren't shown any more. Don't write that ads have run before they have.

### `platforms`

The platforms ad budgets go to. It ships with YouTube, TikTok, Instagram, X, Facebook, Snapchat, Reddit and Telegram.

```json
{ "id": "youtube", "name": "YouTube", "logo": null }
```

`id` is what an ad's `platform` field uses and the logo file name; `name` is what the page says; `logo` is only needed if the file has another name. Up to 8 platforms.

### `launch` and `fees`

The admin panel's settings override `launch.enabled`, `launch.url`, `launch.adShare` and `fees.adsWallet`, so leave those as they are. `fees.curveCreatorFeePct` is pump.fun's creator fee on the bonding curve, in percent (`0.3` = 0.30%). The site doesn't show it any more; it's kept for reference. `fees.reachCutPct` is the percent of each ad budget TREND keeps, if any (`null` = nothing).

### `automation`

Each switch says one part of the work runs by itself. How it works tags a step **Automatic** once its switches are on: Launch needs `launch`, Trade needs `fees`, and Reach needs `fees`, `creative`, `placement` and `links`. Turn one on only when that part really runs by itself.

| Key | Step |
| --- | --- |
| `launch` | The coin is created on-chain straight from the form |
| `fees` | The ad budget is claimed as soon as it covers the price of an ad |
| `creative` | Ads are made without anyone running it by hand |
| `placement` | Ads are bought without anyone placing them by hand |
| `links` | Each ad's link is added to the site without anyone adding it by hand |

### `coins`

Coins listed by hand, with more detail than the admin panel asks for (a `story`, a Telegram link and so on). Each gets a page at `#coin-ID`.

```json
{ "id": "kite", "name": "Kite", "ticker": "KITE", "story": "...", "mint": "THE_CONTRACT_ADDRESS", "image": "https://...", "x": "@kitecoin", "website": "kite.fun", "adShare": 50, "launched": "2026-12-01" }
```

The pump.fun button only appears when `mint` is a real Solana address. Market numbers come live from DexScreener for every coin with a `mint`; a coin it doesn't know yet shows a dash.

### `hidden`

Contract addresses to keep off Explore. The admin panel's **Hide** does the same thing.

### `ads`

One entry per ad that's live. Each shows as a card on its coin's page, with the link to the ad.

```json
{ "coin": "kite", "platform": "x", "date": "2026-12-02", "url": "https://x.com/yourhandle/status/...", "cost": 40 }
```

`coin` is the coin's `id` (for a coin launched on the site, its contract address). `platform` is a platform `id`. `url` is the ad itself or its page in the platform's public ad library. `image` is optional. An ad without a `url` says "Link coming soon." `cost` is what the ad cost in US dollars; the Treasury page adds these up as **Spent on ads**. Leave it out if you don't know it, and never guess.

## Keeping it honest

- A coin only shows as live, and only gets onto Explore, after Solana has confirmed its launch.
- Market numbers are live from DexScreener or not shown at all. Sample coins never show any.
- The treasury balance is read live from Solana or shown as Unavailable. Spent on ads is only the costs you wrote down for real ads.
- The home page names where ad budgets go. It never says an ad has run, and ad cards only appear once real ads are in the file. Keep the wording on the site from suggesting a partnership with the platforms.
- Never add an ad that isn't live, and never put a made-up contract address, link or transaction in the file.

## Logo and share picture

The logo is a chart going up: a white chart line climbing into a violet coin, on deep violet (a soft gradient from `#1f1252` to `#06041a`). `favicon.svg` is the logo itself; the top bar shows it next to the word TREND, the home page shows it large inside the ring of platforms, and the site's example ads draw the same picture. The site's colours are set in one block at the top of the styles: near-black violet `#09031a` for the page with flowing violet light behind everything, see-through violet glass panels, white type and white glowing buttons. The brightest violet, `#9d7bff`, is kept for the coin in the logo.

`og.png` (1200×630) is what X and Telegram show when the site is shared. X only shows it when the page points to it by its full address, so the `og:image` line in `index.html` is `https://reachlaunch.xyz/og.png`.
