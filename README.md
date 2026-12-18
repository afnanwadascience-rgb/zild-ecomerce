# ZILD Website

ZILD is a static website built with HTML, CSS and vanilla JavaScript. It includes the clothing catalogue, Rokomari book/product affiliate listings and an Electronics page. There is no framework, build step, database or checkout system.

## Pages

| Page | File | Purpose |
|---|---|---|
| Home | `index.html` | Brand introduction, featured T-shirts, books and featured products |
| Shop | `shop.html` | T-shirt catalogue with search, category filter and sorting |
| Product detail | `product.html?id=...` | Product gallery, sizes, quantity and Messenger order link |
| Books | `books.html` | Rokomari book and product recommendations |
| Electronics | `electronics.html` | Realme Buds T200 Lite affiliate listing |
| About | `about.html` | About the ZILD brand |
| How to Order | `how-to-order.html` | Ordering instructions |
| FAQ | `faq.html` | Frequently asked questions |
| Contact | `contact.html` | Contact and Messenger information |
| Not found | `404.html` | Custom 404 page |

## Main project files

```text
index.html
shop.html
product.html
books.html
electronics.html
about.html
how-to-order.html
faq.html
contact.html
404.html

js/
  config.js          Site settings and navigation links
  products.js        ZILD T-shirt catalogue
  books.js           Rokomari book/product catalogue
  app.js             Shared site behaviour and product rendering
  product-page.js    Product detail page behaviour

css/
  styles.css         Shared responsive design
  electronics.css    Electronics page styles

assets/
  logo/              ZILD logo files
  products/          Product and book images
  social/            Social sharing image

scripts/
  verify.mjs         Local site QA checks
```

## Run the website locally

Open PowerShell or a terminal in this project folder and run:

```powershell
python -m http.server 8080
```

Then open `http://localhost:8080` in your browser. Do not open `index.html` by double-clicking it; the site uses local asset paths that work correctly through a local server.

## Run the QA checks

The QA script performs static checks and, when it can access a local Chromium/Chrome browser, browser checks for page loading, navigation, images, SEO tags, product search/filter/sort, book listings, Electronics and mobile layout.

```powershell
node scripts/verify.mjs
```

The script starts and stops its own temporary local server. It needs Node.js 22+ and Google Chrome or Chromium. On Windows, set the browser path only when Chrome is installed outside its default location:

```powershell
$env:CHROME_PATH = "C:\Program Files\Google\Chrome\Application\chrome.exe"
node scripts/verify.mjs
```

A `SKIP` result for browser checks means the environment prevented the browser from opening the local test server; it is not a website test pass. Run the script on the Windows computer where the site will be edited/deployed to complete those checks.

## Update the clothing catalogue

Edit `js/products.js`. The current catalogue contains eight ZILD T-shirts. Each product has an ID, name, price, category, descriptions, image paths, sizes and availability.

The product detail URL is generated from the product ID. For example:

```text
product.html?id=zild-tee-001
```

When adding a product:

1. Put its image in `assets/products/`.
2. Add a product object to the `PRODUCTS` array in `js/products.js`.
3. Use a unique, lowercase, hyphenated ID.
4. Set `available: false` when the item is not available.

The shop, home product grids, search and category filters are generated from this file. The existing image filenames still contain `mada-tee` because they are legacy asset filenames; the product names and IDs shown on the website are ZILD.

## Update Rokomari listings

Edit the `BOOKS` array in `js/books.js`. The same 18 entries are rendered on the home page and `books.html`. Each entry includes its Rokomari affiliate URL and local image path.

The Electronics feature is maintained in `electronics.html`. It currently displays the Realme Buds T200 Lite listing. Its affiliate destination and product information are in that page's markup. The image uses a smaller WebP source with the original PNG as a fallback.

Product prices and stock for affiliate listings are controlled by the partner store. The site therefore directs visitors to Rokomari to check the current listing rather than displaying an unverified price.

## Site settings and ordering

Edit `js/config.js` for the shared site settings:

- `messengerUrl`: destination used by the clothing order buttons.
- `facebookUrl`: Facebook page URL; keep it empty until the real page URL is ready.
- `currency` and `currencySymbol`: clothing catalogue currency.
- Delivery, returns and payment information.
- Navigation links, including Electronics.

The Electronics and Rokomari cards use affiliate links with `rel="sponsored"` attributes. The Electronics page also includes an affiliate disclosure.

## SEO and site domain

The current site domain used by the homepage and canonical metadata is:

```text
https://zildclothing.netlify.app
```

Canonical URLs, Open Graph URLs, `robots.txt` and `sitemap.xml` are aligned to this domain. Product detail pages set a product-specific canonical URL using their `id` query parameter. Unknown product IDs are marked `noindex`.

When changing the production domain, update all of the following together:

- Canonical and Open Graph URLs in the HTML pages.
- The `DOMAIN` constant in `js/product-page.js`.
- The URLs in `sitemap.xml`.
- The sitemap URL in `robots.txt`.

The 404 page is intentionally excluded from the sitemap and marked `noindex`.

## Deploy

This is a static website; no build command is needed.

**Vercel:** import the GitHub repository, select the `Other` framework preset, leave the Root Directory set to the project root (blank/default), and leave the Build Command empty. The output directory should be the project root (`.`).

**Netlify:** set the publish directory to the project root and leave the build command empty.

Before pushing the updated files to GitHub:

```powershell
git add .
git commit -m "Fix ZILD navigation, SEO and Electronics page"
git push origin main
```

The root directory must contain `index.html`, `css`, `js` and `assets`. Do not set a Vercel Root Directory to a nested folder name that does not exist in the repository.

---

**ZILD — GO BEYOND.**
