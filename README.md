# BudgetArk Website

Static marketing site for the BudgetArk budgeting app. No build tools, no dependencies - just HTML, CSS, and a little JavaScript.

## Structure

```
index.html      Home page (hero, features, screenshots, themes, mission, reviews, FAQ, download)
news.html       News & updates feed
privacy.html    Privacy policy
support.html    Support page (GitHub issues, email, in-app Send Feedback)
calculators.html Calculator index (generated)
calculators/    One page per calculator (generated)
course.html     Captain's Course chapter outline (generated)
course/         One page per lesson (generated)
release-notes.html  Every app release and its changes (generated)
404.html        Custom not-found page (GitHub Pages serves it automatically)
css/style.css   All styles
js/main.js      Mobile nav toggle, theme switcher, ambient backdrops
js/calculators.js  Calculator math (ported from the app's utils) and UI
js/tax-data-2026.js  Generated from the app's tax tables - do not hand-edit
scripts/check-home.js  Checks for the home page (run after editing it)
```

## Viewing locally

Just open `index.html` in a browser, or run a local server:

```powershell
python -m http.server 8000
# then visit http://localhost:8000
```

## Home page

The home page's layout is the "Home page: Night Watch" block in `css/style.css`.
Every selector in that block starts under `.nw` (the class on `<main>`), so it
cannot change another page, and its colors come only from the theme variables,
so every theme re-skins it. After any edit to `index.html` or that block, run:

```
node scripts/check-home.js            # markup, links, headings, CSS scope
node scripts/check-home.js --render   # the same, plus browser checks in all 16 themes
```

`--render` needs Edge or Chrome installed. It checks page width at phone and
desktop sizes (also with text set 25% larger), tap target sizes, text
contrast (also as a browser without `color-mix()` draws the page, and for
ambient themes against the lightest and darkest parts of the backdrop), the
focus ring on every link and button, a Tab press through the whole page, the
theme switcher, the page with scripts off, and that the other pages still
look the same as the last commit. It also saves a screenshot of every theme and prints the folder.

The home page's wording, links and counts (feature tiles, FAQ entries,
reviews, store buttons) are compared with the last commit. A deliberate
change, such as a new FAQ entry or a refreshed rating, therefore shows as a
failure naming it until it is committed: if the failure names only what you
meant to change, commit. An uncommitted edit to another page shows the same
way in the `--render` run. Layout rules (class names, contrast, tap sizes) are
fixed in the script itself.

## Adding a news post

Open `news.html` and copy one of the `<article class="news-card">` blocks. Paste the copy at the **top** of the `news-list` div (newest first), then edit:

- the `<time datetime="YYYY-MM-DD">` date (both the attribute and the visible text)
- the `news-tag` label (e.g. Announcement, Development, Release)
- the title and paragraph

For a release post, skip the paragraph. Put an empty pair of markers under the
title instead, with the version in the opening one:

```
<!-- release:1.11.2 -->
<!-- /release -->
```

Then run `python scripts/build-release-notes.py`. It fills the markers with one
line per release note (the note's headline) and a link to that version on the
release notes page. Everything between the markers is regenerated on each run,
so do not edit it by hand; anything you write outside them is left alone.

## Adding a theme

Themes mirror the app's `src/theme/themes.ts` presets. To add one:

1. `index.html` - copy a `<button class="theme-card" data-theme="...">` block into the theme grid and set the `--t-*` preview colors (bg, card, cardBorder, accent, text, textDim, success).
2. `css/style.css` - add a `[data-theme="..."]` block mapping the preset's colors onto the site variables (`--parchment`, `--card`, `--border`, `--ink`, `--wood`, `--green`, `--gold`, ...). Ambient themes also set `--bg: transparent` and get an `.ambient` gradient + glass-card rule; add the new id to the home page's glass rule as well (the `html:is([data-theme="deep_space"], ...) .nw .nw-card` selector in the Night Watch block), or the home cards stay unblurred. Check text contrast (`--ink-soft`, `--wood`, `--gold` on `--parchment`; `--accent-text` on `--wood`; `--parchment` on `--green`) stays at or above 4.5:1 - the site palettes are allowed to drift slightly from the app's for that reason. Then add the new id to the `THEMES` list at the top of `scripts/check-home.js` and run `node scripts/check-home.js --render`, which checks the home page's text contrast in the new theme.
3. `js/main.js` - only for ambient themes: add a backdrop SVG function and a branch in `renderAmbient()`.

## Calculators

`calculators/` holds one page per tool and `calculators.html` is the index. Both
are generated: run `python scripts/build-calculators.py` after editing the copy
and FAQs in that script or the interactive markup in `scripts/calculators/*.html`
(never edit the generated pages directly). The nav's Tools dropdown on the other
pages is hand-copied from the same script's `nav_dropdown()`. The
math in `js/calculators.js` is a direct port of the app's `src/utils`
(`calculations.ts`, `chartCalculators.ts`, `taxCalc.ts`, `purchasePlanner.ts`,
`whatIfSpending.ts`, `exchangeCalculator.ts`) - keep them in step when the app
changes a formula. `calcLumpSumGrowth` (a one-time amount compounding monthly)
powers the lump-sum comparison on the investment page and matches the app's
function of the same name. `js/tax-data-2026.js` is generated from the app's
`taxData2026.ts` and `stateTaxData2026.ts` by stripping the TypeScript types;
regenerate it when the app ships a new tax year. `scripts/parity-check.js` compares the site's
functions with the app's compiled utils over a few thousand inputs; the header
of that file has the two commands to run it. The currency tool is the only
thing on the site that makes a network request (to open.er-api.com, and only
when the user presses the button), which is why every page's CSP allows that
one host in `connect-src`.

## Captain's Course

`course.html` and `course/*.html` are the app's Captain's Course (the lessons
on the Charts tab), one page per lesson. Both are generated, so never edit
them directly. The lesson text lives in the app repo; `scripts/course/lessons.json`
is a committed copy of it. When the app adds or changes a lesson:

```
node scripts/extract-course.js ../BudgetArk   # refresh lessons.json from the app
python scripts/build-course.py                # rewrite course.html and course/
```

Then add any new lesson URL to `sitemap.xml`. The page shell (head, nav,
footer) comes from `build-calculators.py`, so a nav change there needs both
build scripts re-run. In-lesson calculator cards link to the matching page
under `calculators/`; lesson actions that open an app screen become a "next
step in the app" note instead.

## Release notes

`release-notes.html` lists every app release, newest first, with an anchor per
version (`release-notes.html#v1-11-2`). It is generated from the app's
user-facing notes (`src/data/releaseNotes.ts`, the list shown under Profile →
Release Notes); `scripts/release-notes/notes.json` is a committed copy. After
each app release:

```
node scripts/extract-release-notes.js ../BudgetArk
python scripts/build-release-notes.py
```

The same script refreshes the release posts on the news page: each one lists
the headline of every note in that version and links here for the full text.
The post's date, tag, and title stay hand-written.

## Automatic sync from the app

`.github/workflows/sync-app-content.yml` runs once a day (09:17 UTC) and on
demand from the Actions tab ("Sync app content" → Run workflow). It checks out
the public app repo, runs the two extract scripts and the two build scripts
for the release notes and the Captain's Course, and commits to `master` only
if a generated file changed. So after an app release is pushed, the release
notes page updates by itself within a day, or right away if you run the
workflow by hand. The site copies whatever the app's `releaseNotes.ts` says,
dates included, so fix a wrong date in the app, not in `notes.json`.

The lists inside existing release posts on the news page update the same way.

Still by hand: adding a news post for a new version (date, title, and the empty
markers), the `softwareVersion` in the home page schema, and a
`sitemap.xml` entry for any brand-new lesson.

## Rating, review, and share image

The App Store rating in the home page schema (`aggregateRating`) and the "5.0 on
the App Store" line in the reviews section are copied by hand. Refresh them
now and then from
`https://itunes.apple.com/lookup?id=6760246006&country=us` (`averageUserRating`,
`userRatingCount`). Written reviews come from
`https://itunes.apple.com/us/rss/customerreviews/id=6760246006/json`.

`assets/og-image.jpg` (1200x630) is the link-preview image for every page. It was
rendered from a small HTML mock using the site's own CSS and a phone
screenshot, so regenerate it the same way if the branding or screenshots change.

## Default theme and Content Security Policy

First-time visitors get Coral; a theme picked on the site is remembered in
localStorage and wins after that. The logo's "Ark" and the nav's Get the App
button use the selected theme's accent (`--wood`). Every page carries a `Content-Security-Policy` meta tag. The inline
theme script is allowed by its SHA-256 hash, so if you edit that script, the
hash in every page's CSP tag must be recomputed (same script on all pages).

## Fonts and screenshots

Fraunces and Inter are self-hosted variable fonts (SIL Open Font License) in
`assets/fonts/`, so visitors never contact Google Fonts. The `@font-face` rules
are at the top of `css/style.css`.

The screenshot strip on the home page uses the App Store screenshots from the
app repo (`../budgetark/screenshots/app-store/iphone-6.9/`), resized to 600px
wide WebP files in `assets/`. When the store screenshots are refreshed, re-export
them the same way and update the captions in `index.html`.

## Deploying

Any static host works:

- **GitHub Pages** - push the repo to GitHub, then Settings → Pages → deploy from branch.
- **Netlify / Vercel / Cloudflare Pages** - drag-and-drop the folder or connect the repo. No build command needed; publish directory is the repo root.
