#!/usr/bin/env node
/* ============================================================================
   ZILD — LOCAL BROWSER QA
   ---------------------------------------------------------------------------
   Starts a temporary static server, opens the site in headless Chromium and
   checks page loading, local assets, navigation, SEO metadata, the T-shirt
   catalogue, books, Electronics, product details and mobile behaviour.

   Run:  node scripts/verify.mjs

   Optional: set CHROME_PATH to your Chromium / Google Chrome executable.
   No npm packages are required (Node.js 22+ and Chromium/Chrome are needed).
   ========================================================================== */

import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DOMAIN = "https://zildclothing.netlify.app";
const MESSENGER = "https://www.messenger.com/t/1366008693268830";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
let failures = 0;
let checksPassed = 0;
let skipped = 0;
let server;
let browser;
let client;
let baseUrl;
let currentIssues = [];

function check(name, ok, detail = "") {
  results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  → ${detail}` : ""}`);
  if (ok) checksPassed += 1;
  else failures += 1;
}

function skip(name, detail = "") {
  results.push(`SKIP  ${name}${detail ? `  → ${detail}` : ""}`);
  skipped += 1;
}

function mimeType(file) {
  const ext = path.extname(file).toLowerCase();
  return ({
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".xml": "application/xml; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".ico": "image/x-icon"
  })[ext] || "application/octet-stream";
}

async function startServer() {
  server = http.createServer((req, res) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    } catch {
      res.writeHead(400).end("Bad request");
      return;
    }

    if (pathname.endsWith("/")) pathname += "index.html";
    const target = path.resolve(ROOT, `.${pathname}`);
    if (target !== ROOT && !target.startsWith(ROOT + path.sep)) {
      res.writeHead(403).end("Forbidden");
      return;
    }

    fs.stat(target, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found");
        return;
      }
      res.writeHead(200, {
        "Content-Type": mimeType(target),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      fs.createReadStream(target).pipe(res);
    });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
}

async function findFreePort() {
  const probe = net.createServer();
  await new Promise((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", resolve);
  });
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

function getChromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const candidates = process.platform === "win32"
    ? [
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
        path.join(process.env.LOCALAPPDATA || "", "Google/Chrome/Application/chrome.exe")
      ]
    : process.platform === "darwin"
      ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium"]
      : ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"];
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) || "chromium";
}

async function connectChrome() {
  const chromePath = getChromePath();
  const port = await findFreePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "zild-qa-chrome-"));
  browser = spawn(chromePath, [
    "--headless=new",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--no-proxy-server",
    "--proxy-bypass-list=<-loopback>",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-scrollbars",
    "about:blank"
  ], { stdio: "ignore" });

  let wsUrl = null;
  for (let attempt = 0; attempt < 100 && !wsUrl; attempt += 1) {
    if (browser.exitCode !== null) {
      throw new Error(`Chrome exited with code ${browser.exitCode}. Check CHROME_PATH: ${chromePath}`);
    }
    await sleep(200);
    try {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
      wsUrl = targets.find((target) => target.type === "page")?.webSocketDebuggerUrl || null;
    } catch {
      // Chromium is still starting.
    }
  }
  if (!wsUrl) throw new Error(`Could not connect to headless Chrome. Check CHROME_PATH: ${chromePath}`);

  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });

  let nextId = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
      return;
    }
    for (const listener of listeners) listener(message);
  });

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    nextId += 1;
    pending.set(nextId, { resolve, reject });
    ws.send(JSON.stringify({ id: nextId, method, params }));
  });

  client = {
    send,
    on: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close: () => { try { ws.close(); } catch {} }
  };
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Network.enable");
}

function collectIssues() {
  currentIssues = [];
  client.on((message) => {
    if (message.method === "Runtime.exceptionThrown") {
      const details = message.params.exceptionDetails;
      currentIssues.push(`JS exception: ${details.text}`);
    } else if (message.method === "Runtime.consoleAPICalled") {
      const { type, args = [] } = message.params;
      if (type === "error") {
        const messageText = args.map((arg) => arg.value ?? arg.description ?? "").join(" ");
        currentIssues.push(`console.error: ${messageText}`);
      }
    } else if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
      currentIssues.push(`browser log: ${message.params.entry.text}`);
    } else if (message.method === "Network.responseReceived" && message.params.response.status >= 400) {
      currentIssues.push(`HTTP ${message.params.response.status}: ${message.params.response.url}`);
    } else if (message.method === "Network.loadingFailed" && !message.params.canceled) {
      currentIssues.push(`request failed: ${message.params.errorText}`);
    }
  });
}

async function goto(url) {
  let removeListener = () => {};
  const loaded = new Promise((resolve) => {
    const timeout = setTimeout(resolve, 12000);
    removeListener = client.on((message) => {
      if (message.method === "Page.loadEventFired") {
        clearTimeout(timeout);
        removeListener();
        resolve();
      }
    });
  });
  await client.send("Page.navigate", { url });
  await loaded;
  await sleep(350);
}

async function setViewport(width, height = 900, mobile = false) {
  await client.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile
  });
}

async function evaluate(expression) {
  const output = await client.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true
  });
  if (output.exceptionDetails) throw new Error(output.exceptionDetails.text);
  return output.result.value;
}

async function screenshot(name) {
  const output = await client.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true
  });
  const folder = path.join(os.tmpdir(), "zild-qa-screenshots");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, `${name}.png`), Buffer.from(output.data, "base64"));
}


function staticReferenceAudit() {
  const missing = [];
  let checked = 0;

  function resolveReference(sourceFile, reference) {
    const value = String(reference || "").trim();
    if (!value || /^(?:#|https?:|mailto:|tel:|javascript:|data:)/i.test(value)) return null;
    const pathname = value.split(/[?#]/, 1)[0];
    if (!pathname) return null;
    const target = pathname.startsWith("/")
      ? path.resolve(ROOT, `.${pathname}`)
      : path.resolve(path.dirname(sourceFile), pathname);
    if (target !== ROOT && !target.startsWith(ROOT + path.sep)) return target;
    return target;
  }

  for (const file of fs.readdirSync(ROOT).filter((name) => name.endsWith(".html"))) {
    const fullPath = path.join(ROOT, file);
    const html = fs.readFileSync(fullPath, "utf8");
    const attrs = [...html.matchAll(/\b(?:href|src|srcset)\s*=\s*["']([^"']+)["']/gi)];
    for (const match of attrs) {
      if (match[1].trim().startsWith("data:")) continue;
      const refs = match[0].toLowerCase().includes("srcset=")
        ? match[1].split(",").map((part) => part.trim().split(/\s+/)[0])
        : [match[1].trim()];
      for (const ref of refs) {
        const target = resolveReference(fullPath, ref);
        if (!target) continue;
        checked += 1;
        if (!fs.existsSync(target)) missing.push(`${file}: ${ref}`);
      }
    }
  }

  for (const file of ["js/products.js", "js/books.js"]) {
    const fullPath = path.join(ROOT, file);
    const source = fs.readFileSync(fullPath, "utf8");
    for (const match of source.matchAll(/["'](\/?assets\/[^"']+)["']/g)) {
      const target = path.resolve(ROOT, match[1].replace(/^\/+/, ""));
      checked += 1;
      if (!fs.existsSync(target)) missing.push(`${file}: ${match[1]}`);
    }
  }

  for (const file of fs.readdirSync(path.join(ROOT, "css")).filter((name) => name.endsWith(".css"))) {
    const fullPath = path.join(ROOT, "css", file);
    const source = fs.readFileSync(fullPath, "utf8");
    for (const match of source.matchAll(/url\(([^)]+)\)/gi)) {
      const ref = match[1].trim().replace(/^['"]|['"]$/g, "");
      const target = resolveReference(fullPath, ref);
      if (!target) continue;
      checked += 1;
      if (!fs.existsSync(target)) missing.push(`${path.relative(ROOT, fullPath)}: ${ref}`);
    }
  }

  check("Local references: HTML, CSS and catalogue assets exist", missing.length === 0, `${checked} references checked${missing.length ? `; missing: ${missing.join(" | ")}` : ""}`);
}

function javascriptSyntaxAudit() {
  const files = [
    ...fs.readdirSync(path.join(ROOT, "js")).filter((name) => name.endsWith(".js")).map((name) => path.join(ROOT, "js", name)),
    ...fs.readdirSync(path.join(ROOT, "scripts")).filter((name) => name.endsWith(".js") || name.endsWith(".mjs")).map((name) => path.join(ROOT, "scripts", name))
  ];
  const errors = [];
  for (const file of files) {
    const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
    if (result.status !== 0) errors.push(`${path.relative(ROOT, file)}: ${(result.stderr || result.stdout).trim()}`);
  }
  check("JavaScript: all project scripts pass syntax checks", errors.length === 0, errors.join(" | "));
}

function staticChecks() {
  const files = fs.readdirSync(ROOT).filter((file) => file.endsWith(".html"));
  const expectedDomain = DOMAIN;
  let oldDomainFound = false;
  const missingCanonical = [];
  const wrongCanonical = [];
  const wrongOpenGraphUrl = [];
  const missingNav = [];
  for (const file of files) {
    const html = fs.readFileSync(path.join(ROOT, file), "utf8");
    if (/madaclothing\.vercel\.app/i.test(html)) oldDomainFound = true;
    if (file !== "404.html") {
      const canonical = html.match(/<link\b[^>]*rel=["']canonical["'][^>]*href=["']([^"']+)["']/i);
      const ogUrl = html.match(/<meta\b[^>]*property=["']og:url["'][^>]*content=["']([^"']+)["']/i);
      if (!canonical) missingCanonical.push(file);
      else if (!canonical[1].startsWith(expectedDomain)) wrongCanonical.push(`${file}: ${canonical[1]}`);
      if (!ogUrl || !ogUrl[1].startsWith(expectedDomain)) {
        wrongOpenGraphUrl.push(file);
      }
    }
    if (!html.includes('data-nav="electronics"')) missingNav.push(file);
  }
  check("SEO: old MADA domain removed", !oldDomainFound);
  check("SEO: canonical tags use the ZILD domain", missingCanonical.length === 0 && wrongCanonical.length === 0,
    [...missingCanonical, ...wrongCanonical].join(", "));
  check("SEO: Open Graph URLs use the ZILD domain", wrongOpenGraphUrl.length === 0, wrongOpenGraphUrl.join(", "));
  check("Navigation: Electronics appears on every HTML page", missingNav.length === 0, missingNav.join(", "));

  const config = fs.readFileSync(path.join(ROOT, "js/config.js"), "utf8");
  check("Config: Electronics is in the central navigation list", /label:\s*"Electronics".*href:\s*"electronics\.html".*key:\s*"electronics"/.test(config));

  const robots = fs.readFileSync(path.join(ROOT, "robots.txt"), "utf8");
  check("SEO: robots.txt points to the live sitemap", robots.includes(`Sitemap: ${expectedDomain}/sitemap.xml`));

  const sitemap = fs.readFileSync(path.join(ROOT, "sitemap.xml"), "utf8");
  const locations = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  const requiredSitemapUrls = [
    `${expectedDomain}/`,
    `${expectedDomain}/shop.html`,
    `${expectedDomain}/books.html`,
    `${expectedDomain}/electronics.html`,
    `${expectedDomain}/about.html`,
    `${expectedDomain}/how-to-order.html`,
    `${expectedDomain}/faq.html`,
    `${expectedDomain}/contact.html`,
    `${expectedDomain}/product.html?id=zild-tee-001`,
    `${expectedDomain}/product.html?id=zild-tee-002`,
    `${expectedDomain}/product.html?id=zild-tee-003`,
    `${expectedDomain}/product.html?id=zild-tee-004`,
    `${expectedDomain}/product.html?id=zild-tee-005`,
    `${expectedDomain}/product.html?id=zild-tee-006`,
    `${expectedDomain}/product.html?id=zild-tee-007`,
    `${expectedDomain}/product.html?id=zild-tee-008`
  ];
  check("SEO: sitemap contains all regular pages and eight product URLs", requiredSitemapUrls.every((url) => locations.includes(url)), `${locations.length} URLs`);
  check("SEO: sitemap excludes the 404 page", !locations.some((url) => url.endsWith("/404.html")));
  check("Electronics: compressed WebP image exists", fs.existsSync(path.join(ROOT, "assets/products/realme-buds-t200-lite.webp")));

  const brandGenerator = fs.readFileSync(path.join(ROOT, "scripts/generate-brand-assets.ps1"), "utf8");
  const brandGeneratorIsZild = !/\bMADA\b/i.test(brandGenerator) &&
    brandGenerator.includes("DrawLine($pen, 15, 18, 49, 18)") &&
    brandGenerator.includes("og-cover.png was preserved");
  check("Brand generator: uses the ZILD mark and preserves custom social artwork", brandGeneratorIsZild);

  staticReferenceAudit();
  javascriptSyntaxAudit();
}

async function runBrowserChecks() {
  await connectChrome();
  collectIssues();

  await goto(baseUrl + "/index.html");
  const browserPreflight = await evaluate(`({
    title: document.title,
    hasHeader: !!document.querySelector(".site-header"),
    hasMain: !!document.querySelector("main#main")
  })`);
  if (!browserPreflight.hasHeader || !browserPreflight.hasMain) {
    throw new Error("BROWSER_UNAVAILABLE: The local site server opened a browser policy/interstitial page instead of the website. Run this QA script on your Windows computer with Chrome access to localhost; static checks have still been completed.");
  }

  const pages = [
    ["home", "/index.html", "home"],
    ["shop", "/shop.html", "shop"],
    ["product", "/product.html?id=zild-tee-001", "shop"],
    ["books", "/books.html", "books"],
    ["electronics", "/electronics.html", "electronics"],
    ["about", "/about.html", "about"],
    ["how-to-order", "/how-to-order.html", "how-to-order"],
    ["faq", "/faq.html", "faq"],
    ["contact", "/contact.html", "contact"],
    ["404", "/404.html", ""]
  ];

  await setViewport(1440, 900, false);
  for (const [name, route, pageKey] of pages) {
    currentIssues = [];
    await goto(baseUrl + route);
    const info = await evaluate(`(() => {
      const canonical = document.querySelector('link[rel="canonical"]')?.href || "";
      const imgErrors = [...document.images].filter((image) => image.complete && image.naturalWidth === 0)
        .map((image) => image.getAttribute("src"));
      return {
        title: document.title,
        h1: document.querySelector("h1")?.textContent?.trim() || "",
        header: !!document.querySelector(".site-header"),
        footer: !!document.querySelector(".site-footer"),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        canonical,
        desktopElectronics: !!document.querySelector('.nav-desktop a[data-nav="electronics"][href*="electronics.html"]'),
        mobileElectronics: !!document.querySelector('#mobile-menu a[data-nav="electronics"][href*="electronics.html"]'),
        activeNav: document.querySelector('[data-nav="${pageKey}"]')?.getAttribute("aria-current") || "",
        messenger: [...document.querySelectorAll("a[data-messenger]")].map((a) => a.href),
        messengerBlank: [...document.querySelectorAll("a[data-messenger]")].every((a) => a.target === "_blank"),
        brokenImages: imgErrors
      };
    })()`);

    check(`${name}: page title`, info.title.length > 8, info.title);
    check(`${name}: visible H1`, info.h1.length > 0, info.h1);
    check(`${name}: shared header and footer`, info.header && info.footer);
    check(`${name}: no desktop horizontal overflow`, info.overflow <= 1, `${info.overflow}px`);
    check(`${name}: Electronics desktop/mobile navigation`, info.desktopElectronics && info.mobileElectronics);
    if (pageKey) check(`${name}: active navigation state`, info.activeNav === "page", info.activeNav);
    if (name !== "404") check(`${name}: canonical points to ZILD domain`, info.canonical.startsWith(DOMAIN), info.canonical);
    check(`${name}: no broken images`, info.brokenImages.length === 0, info.brokenImages.join(", "));
    if (info.messenger.length) {
      check(`${name}: Messenger links use the configured URL`, info.messenger.every((url) => url === MESSENGER));
      check(`${name}: Messenger links open safely in a new tab`, info.messengerBlank);
    }
    check(`${name}: no console or network errors`, currentIssues.length === 0, currentIssues.join(" | "));
  }

  // Home: product grids and book recommendations should populate from data files.
  currentIssues = [];
  await goto(baseUrl + "/index.html");
  const home = await evaluate(`(() => ({
    products: typeof PRODUCTS !== "undefined" ? PRODUCTS.length : 0,
    featured: document.querySelectorAll("#featured-grid .card").length,
    arrivals: document.querySelectorAll("#arrivals-grid .card").length,
    categories: document.querySelectorAll("#category-grid .cat-card").length,
    books: typeof BOOKS !== "undefined" ? BOOKS.length : 0,
    renderedBooks: document.querySelectorAll("#home-books-grid .book-card").length
  }))()`);
  check("Home: all eight T-shirts exist in the catalogue", home.products === 8, `${home.products} products`);
  check("Home: featured products render", home.featured === home.products, `${home.featured} cards`);
  check("Home: new arrivals render", home.arrivals > 0, `${home.arrivals} cards`);
  check("Home: current category cards render", home.categories > 0, `${home.categories} categories`);
  check("Home: books render from the shared book catalogue", home.renderedBooks === home.books && home.books > 0, `${home.renderedBooks}/${home.books}`);
  await screenshot("desktop-home");

  // Shop: search, category filter, sort and empty state.
  currentIssues = [];
  await goto(baseUrl + "/shop.html");
  const shop = await evaluate(`(() => {
    const grid = document.querySelector("#shop-grid");
    const search = document.querySelector("#shop-search");
    const chips = [...document.querySelectorAll("#shop-categories [data-category]")];
    const total = grid.querySelectorAll(".card").length;
    search.value = "essential";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    const afterSearch = grid.querySelectorAll(".card").length;
    search.value = "";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    const categoryChip = chips.find((chip) => chip.dataset.category === "T-Shirts");
    if (categoryChip) categoryChip.click();
    const afterFilter = grid.querySelectorAll(".card").length;
    const categories = [...grid.querySelectorAll(".card__cat")].map((element) => element.textContent.trim());
    const sort = document.querySelector("#shop-sort");
    sort.value = "price-asc";
    sort.dispatchEvent(new Event("change", { bubbles: true }));
    const prices = [...grid.querySelectorAll(".card__price")].map((element) => Number(element.textContent.replace(/[^0-9]/g, "")));
    search.value = "no-such-zild-item";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    const emptyShown = !document.querySelector("#shop-empty").hidden;
    return { total, chipCount: chips.length, afterSearch, afterFilter, categories, sorted: prices.every((price, i) => i === 0 || prices[i - 1] <= price), emptyShown };
  })()`);
  check("Shop: all eight T-shirt cards render", shop.total === 8, `${shop.total} cards`);
  check("Shop: category chips match current catalogue", shop.chipCount === 2, `${shop.chipCount} chips`);
  check("Shop: search returns the matching T-shirt", shop.afterSearch === 1, `${shop.afterSearch} match(es)`);
  check("Shop: T-shirt category filter works", shop.afterFilter === 8 && shop.categories.every((category) => category === "T-Shirts"));
  check("Shop: ascending price sort works", shop.sorted);
  check("Shop: no-results state appears", shop.emptyShown);
  check("Shop: no console or network errors", currentIssues.length === 0, currentIssues.join(" | "));
  await screenshot("desktop-shop");

  // Product detail: current ID, dynamic canonical and quantity controls.
  currentIssues = [];
  await goto(baseUrl + "/product.html?id=zild-tee-001");
  const product = await evaluate(`(() => {
    const quantity = document.querySelector("#qty-input");
    document.querySelector('[data-qty="1"]').click();
    const afterPlus = quantity.value;
    document.querySelector('[data-qty="-1"]').click();
    return {
      name: document.querySelector("#product-name").textContent.trim(),
      price: document.querySelector("#product-price").textContent.trim(),
      sizes: document.querySelectorAll("#product-sizes input").length,
      thumbs: document.querySelectorAll("#product-thumbs button").length,
      related: document.querySelectorAll("#related-grid .card").length,
      orderHref: document.querySelector("#product-order a[data-messenger]")?.href || "",
      afterPlus,
      summary: document.querySelector("#selection-summary").textContent.trim(),
      canonical: document.querySelector('link[rel="canonical"]')?.href || "",
      ogUrl: document.querySelector('meta[property="og:url"]')?.content || ""
    };
  })()`);
  check("Product: current ZILD product loads", product.name === "ZILD Essential Tee", product.name);
  check("Product: price displays in BDT", product.price === "৳600", product.price);
  check("Product: available sizes render", product.sizes === 4, `${product.sizes} sizes`);
  check("Product: gallery renders", product.thumbs > 0, `${product.thumbs} thumbnails`);
  check("Product: related products render", product.related > 0, `${product.related} cards`);
  check("Product: order button opens Messenger", product.orderHref === MESSENGER, product.orderHref);
  check("Product: quantity stepper increments", product.afterPlus === "2", product.afterPlus);
  check("Product: selection summary is populated", product.summary.includes("S") && product.summary.includes("Qty 1"), product.summary);
  const expectedProductUrl = `${DOMAIN}/product.html?id=zild-tee-001`;
  check("Product: canonical and Open Graph URLs are product-specific", product.canonical === expectedProductUrl && product.ogUrl === expectedProductUrl, product.canonical);
  check("Product: no console or network errors", currentIssues.length === 0, currentIssues.join(" | "));
  await screenshot("desktop-product");

  // Invalid product IDs should show the fallback and prevent indexing.
  currentIssues = [];
  await goto(baseUrl + "/product.html?id=not-a-real-product");
  const missingProduct = await evaluate(`(() => ({
    missing: !document.querySelector("#product-missing").hidden,
    hiddenRoot: document.querySelector("#product-root").hidden,
    robots: document.querySelector('meta[name="robots"]')?.content || ""
  }))()`);
  check("Product: unknown ID shows the not-found state", missingProduct.missing && missingProduct.hiddenRoot);
  check("Product: unknown ID is marked noindex", missingProduct.robots.includes("noindex"), missingProduct.robots);
  check("Product: unknown ID has no console errors", currentIssues.length === 0, currentIssues.join(" | "));

  // Books page: all entries and every image must load.
  currentIssues = [];
  await goto(baseUrl + "/books.html");
  const books = await evaluate(`(() => ({
    expected: typeof BOOKS !== "undefined" ? BOOKS.length : 0,
    rendered: document.querySelectorAll("#books-grid .book-card").length,
    countLabel: document.querySelector("#books-count")?.textContent.trim() || "",
    badImages: [...document.querySelectorAll("#books-grid img")].filter((img) => img.complete && img.naturalWidth === 0).map((img) => img.src)
  }))()`);
  check("Books: all affiliate catalogue entries render", books.expected > 0 && books.rendered === books.expected, `${books.rendered}/${books.expected}`);
  check("Books: count label updates", books.countLabel.includes(String(books.expected)), books.countLabel);
  check("Books: no broken book covers", books.badImages.length === 0, books.badImages.join(", "));
  check("Books: no console or network errors", currentIssues.length === 0, currentIssues.join(" | "));
  await screenshot("desktop-books");

  // Electronics: product, affiliate link, metadata and responsive picture.
  currentIssues = [];
  await goto(baseUrl + "/electronics.html");
  const electronics = await evaluate(`(() => ({
    productTitle: document.querySelector(".electronics-product__title")?.textContent.trim() || "",
    affiliateLinks: [...document.querySelectorAll('a[rel*="sponsored"]')].map((link) => link.href),
    hasWebp: !!document.querySelector('picture source[type="image/webp"][srcset*="realme-buds-t200-lite.webp"]'),
    imageLoaded: !!document.querySelector(".electronics-product__visual img")?.naturalWidth,
    canonical: document.querySelector('link[rel="canonical"]')?.href || ""
  }))()`);
  check("Electronics: Realme listing renders", electronics.productTitle.includes("Realme Buds T200 Lite"), electronics.productTitle);
  check("Electronics: Rokomari affiliate links are present", electronics.affiliateLinks.length >= 1 && electronics.affiliateLinks.every((url) => url.startsWith("https://rkmri.co/")));
  check("Electronics: responsive WebP image source is configured", electronics.hasWebp);
  check("Electronics: product image loads", electronics.imageLoaded);
  check("Electronics: canonical metadata is correct", electronics.canonical === `${DOMAIN}/electronics.html`, electronics.canonical);
  check("Electronics: no console or network errors", currentIssues.length === 0, currentIssues.join(" | "));
  await screenshot("desktop-electronics");

  // Check phone, tablet and narrow-desktop widths on the most interactive pages.
  for (const width of [360, 390, 768, 960, 1024, 1280]) {
    const isMobile = width < 960;
    await setViewport(width, 820, isMobile);
    for (const [name, route] of [
      ["home", "/index.html"],
      ["shop", "/shop.html"],
      ["books", "/books.html"],
      ["electronics", "/electronics.html"],
      ["product", "/product.html?id=zild-tee-001"]
    ]) {
      currentIssues = [];
      await goto(baseUrl + route);
      const responsive = await evaluate(`(() => ({
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        menuToggleVisible: getComputedStyle(document.querySelector("#nav-toggle")).display !== "none",
        productCards: document.querySelectorAll("#shop-grid .card, #featured-grid .card").length
      }))()`);
      check(`${width}px ${name}: no horizontal overflow`, responsive.overflow <= 1, `${responsive.overflow}px`);
      if (width < 960) check(`${width}px ${name}: mobile menu control is visible`, responsive.menuToggleVisible);
      check(`${width}px ${name}: no console or network errors`, currentIssues.length === 0, currentIssues.join(" | "));
    }
  }

  // Mobile menu open/close and navigation destination.
  await setViewport(390, 780, true);
  currentIssues = [];
  await goto(baseUrl + "/index.html");
  const menuBefore = await evaluate(`(() => {
    const toggle = document.querySelector("#nav-toggle");
    const panel = document.querySelector("#mobile-menu");
    const hiddenInitially = panel.hidden;
    toggle.click();
    const opened = !panel.hidden && toggle.getAttribute("aria-expanded") === "true";
    toggle.click();
    const closed = panel.hidden && toggle.getAttribute("aria-expanded") === "false";
    return { hiddenInitially, opened, closed };
  })()`);
  check("Mobile menu: hidden by default", menuBefore.hiddenInitially);
  check("Mobile menu: opens", menuBefore.opened);
  check("Mobile menu: closes", menuBefore.closed);
  await evaluate(`document.querySelector('#mobile-menu a[data-nav="electronics"]').click()`);
  await sleep(700);
  const mobileDestination = await evaluate(`({ path: location.pathname, menuHidden: document.querySelector("#mobile-menu").hidden })`);
  check("Mobile menu: Electronics link navigates to the correct page", mobileDestination.path.endsWith("/electronics.html"), mobileDestination.path);
  check("Mobile menu: closes after selecting a page", mobileDestination.menuHidden);
  await screenshot("mobile-electronics");
}

async function cleanup() {
  if (client) client.close();
  if (browser && browser.exitCode === null) browser.kill();
  if (server) await new Promise((resolve) => server.close(resolve));
}

try {
  staticChecks();
  await startServer();
  try {
    await runBrowserChecks();
  } catch (error) {
    if (String(error?.message || error).startsWith("BROWSER_UNAVAILABLE:")) {
      skip("Headless browser checks", String(error.message).replace("BROWSER_UNAVAILABLE:", "").trim());
    } else {
      throw error;
    }
  }
} catch (error) {
  console.error(`\nQA could not complete: ${error.stack || error.message || error}`);
  failures += 1;
} finally {
  await cleanup();
}

console.log("\n" + results.join("\n"));
console.log(`\n${checksPassed} passed, ${skipped} skipped, ${failures} failed.`);
console.log(`Screenshots: ${path.join(os.tmpdir(), "zild-qa-screenshots")}`);
process.exit(failures ? 1 : 0);
