/* Checks for the home page: index.html and the "Home page: Night Watch" block
   in css/style.css. Run it after editing either one.

     node scripts/check-home.js            static checks S1-S17 and S19
     node scripts/check-home.js --render   the same, plus browser checks R1-R12 and
                                           screenshots (needs Edge or Chrome)

   Options:
     --only S4,R5          run just these checks (R checks also need --render)
     --scope "<selectors>" limit R3, R5 and R6 to these elements (default: main)
     --shots <dir>         where screenshots go (default: the system temp folder)
     --baseline <dir>      compare with a copy of the site in <dir>, not the last commit
     --dead-classes        list classes css/style.css still styles but no page uses

   The reference is the last commit (git HEAD). The header, footer, links and
   the CSS other pages share must be unchanged, and the other pages must look
   the same (R7). The home page's wording, links and counts (feature tiles, FAQ
   entries, reviews, store buttons) must match the last commit too, so a
   deliberate change shows up as a FAIL naming it until it is committed. Until
   the Night Watch page itself is committed, they are checked against the
   design doc instead.
   Layout rules (class names, heading order, the CSS scope, contrast, focus
   rings, tap sizes) are fixed in this file: change them here.

   S18 (no file but the home page's own is changed) runs only when named:
   --only S18.

   No dependencies. Writes nothing inside the repo. Exits non-zero on a failure. */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const zlib = require('zlib');
const { execFileSync, spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
// When a theme is added (README, "Adding a theme"), add its id here too.
const THEMES = ['forest_gold', 'neon_purple', 'slate_dark', 'rose_light', 'synthwave', 'deepforest',
  'ark_parchment', 'ocean_coral', 'slate', 'classic', 'deep_space', 'deep_sea', 'lighthouse',
  'chart_room', 'harbor_dawn', 'ledger'];
const DEFAULT_THEME = 'ocean_coral';
const THEME_KEY = 'budgetark-site-theme';
const NW_START = '/* ---------- Home page: Night Watch ---------- */';
const NW_END = '/* ---------- Responsive ---------- */';
const INNER_PAGES = ['calculators.html', 'calculators/compound-interest.html', 'course.html',
  'course/compounding.html', 'news.html', 'release-notes.html', 'support.html', 'privacy.html', '404.html'];

// ---------------------------------------------------------------- files

const lf = (s) => s.replace(/\r\n/g, '\n');
const git = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });
const cache = {};
const once = (key, make) => (key in cache ? cache[key] : (cache[key] = make()));
const work = (p) => once('w:' + p, () => lf(fs.readFileSync(path.join(ROOT, p), 'utf8')));
let BASELINE = null; // --baseline <dir>: a copy of the site to compare with, in place of the last commit
const head = (p) => once('h:' + p, () => lf(BASELINE ? fs.readFileSync(path.join(BASELINE, p), 'utf8') : git(['show', 'HEAD:' + p])));
const mainOf = (html) => {
  const i = html.indexOf('<main'), j = html.lastIndexOf('</main>');
  return i < 0 || j < 0 ? '' : html.slice(i, j + 7);
};

// ---------------------------------------------------------------- tiny HTML reader
// The home page is hand-written, regular HTML, so regular expressions are enough.

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
/** Visible text: tags removed, entities decoded, whitespace collapsed. */
const text = (s) => decode(String(s).replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
/** A block with each line's indentation removed, so a moved block compares equal. */
const flat = (s) => String(s).split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
const attr = (openTag, name) => {
  const m = new RegExp('\\s' + name + '="([^"]*)"').exec(openTag);
  return m ? m[1] : null;
};

function closeOf(html, tag, from) {
  const re = new RegExp('<(/?)' + tag + '\\b[^>]*>', 'g');
  re.lastIndex = from;
  let depth = 1, m;
  while ((m = re.exec(html))) {
    if (m[1]) { if (--depth === 0) return m.index; } else if (!/\/>$/.test(m[0])) depth++;
  }
  return -1;
}

/** Every <tag> whose class list holds all of `classes`, in document order. */
function els(html, tag, classes) {
  const out = [];
  const open = new RegExp('<' + tag + '\\b[^>]*>', 'g');
  let m;
  while ((m = open.exec(html))) {
    const cls = (attr(m[0], 'class') || '').split(/\s+/).filter(Boolean);
    if (classes && !classes.every((c) => cls.includes(c))) continue;
    const end = closeOf(html, tag, open.lastIndex);
    out.push({
      open: m[0], cls, index: m.index,
      inner: end < 0 ? '' : html.slice(open.lastIndex, end),
      outer: end < 0 ? m[0] : html.slice(m.index, end + tag.length + 3),
    });
  }
  return out;
}
const sectionById = (html, id) => els(html, 'section').find((s) => attr(s.open, 'id') === id) || null;
/** Text of the first element matching any of the class sets (new name first, then the old one). */
const firstText = (html, tag, classSets) => {
  for (const c of classSets) { const a = els(html, tag, c); if (a.length) return text(a[0].inner); }
  return null;
};
const firstDiff = (a, b) => {
  const x = a.split('\n'), y = b.split('\n');
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i++;
  return ' (first difference: "' + String(x[i] === undefined ? '<end>' : x[i]).trim().slice(0, 90) + '")';
};

// ---------------------------------------------------------------- tiny CSS reader

const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** Split on commas that are not inside (), [] or quotes. */
function splitTop(s) {
  const out = [];
  let depth = 0, q = null, cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { cur += c; if (c === '\\') cur += s[++i] || ''; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === '(' || c === '[') depth++; else if (c === ')' || c === ']') depth--;
    if (c === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out.map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/** css -> ordered [{ context, part, body }]: one entry per comma-separated selector. */
function parseCss(css) {
  const src = stripComments(css);
  const out = [];
  const skip = (i, to, stops) => { // advance to the first char in `stops`, stepping over quoted strings
    let q = null;
    for (; i < to; i++) {
      const c = src[i];
      if (q) { if (c === '\\') i++; else if (c === q) q = null; } else if (c === '"' || c === "'") q = c;
      else if (stops.includes(c)) return i;
    }
    return to;
  };
  (function walk(from, to, context) {
    let i = from;
    while (i < to) {
      const j = skip(i, to, '{;}');
      const prelude = src.slice(i, j).replace(/\s+/g, ' ').trim();
      if (j >= to) break;
      if (src[j] !== '{') { i = j + 1; continue; } // @import, @charset, a stray brace
      let k = j + 1, depth = 1;
      while (k < to && depth) {
        k = skip(k, to, '{}');
        if (k >= to) break;
        depth += src[k] === '{' ? 1 : -1;
        k++;
      }
      const bodyStart = j + 1, bodyEnd = k - 1;
      if (/^@(media|supports|layer|container|document|(-\w+-)?keyframes)\b/.test(prelude)) {
        walk(bodyStart, bodyEnd, (context ? context + ' ' : '') + prelude);
      } else {
        const body = src.slice(bodyStart, bodyEnd).replace(/\s+/g, ' ').trim();
        for (const part of splitTop(prelude)) out.push({ context, part, body });
      }
      i = k;
    }
  })(0, src.length, '');
  return out;
}

/** `X :is(.a, .b) Y` -> [`X .a Y`, `X .b Y`]; the same for :where(). */
function expandIs(part) {
  const m = /:(is|where)\(/.exec(part);
  if (!m) return [part];
  const start = m.index + m[0].length;
  let i = start, depth = 1;
  while (i < part.length && depth) { if (part[i] === '(') depth++; else if (part[i] === ')') depth--; i++; }
  return splitTop(part.slice(start, i - 1)).flatMap((a) => expandIs(part.slice(0, m.index) + a + part.slice(i)));
}

const CLASS_RE = /\.(-?[_a-zA-Z][\w-]*)/g;
const noAttrs = (part) => part.replace(/\[[^\]]*\]/g, '');
/** Classes an element must carry for the selector to match (so not the ones inside :not()). */
const classTokens = (part) => [...noAttrs(part).replace(/:not\((?:[^()]|\([^()]*\))*\)/g, '').matchAll(CLASS_RE)].map((m) => m[1]);
const allClassTokens = (part) => [...noAttrs(part).matchAll(CLASS_RE)].map((m) => m[1]);

const nwBlock = (css) => {
  const i = css.indexOf(NW_START), j = css.indexOf(NW_END);
  return i < 0 || j < i ? null : { i, j, text: css.slice(i, j) };
};
const withoutNw = (css) => { const b = nwBlock(css); return b ? css.slice(0, b.i) + css.slice(b.j) : css; };

// ---------------------------------------------------------------- which classes other pages use

function walkFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'docs') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(p, out); else out.push(path.relative(ROOT, p).replace(/\\/g, '/'));
  }
  return out;
}
const words = (s) => s.split(/[^\w-]+/).filter(Boolean);
/** Tokens of every class="…", class=\"…\" and class='…' in a text. */
const classAttrTokens = (txt) => {
  const out = [];
  for (const m of txt.matchAll(/class\s*=\s*\\?"([^"\\]*)\\?"/g)) out.push(...words(m[1]));
  for (const m of txt.matchAll(/class\s*=\s*'([^']*)'/g)) out.push(...words(m[1]));
  return out;
};

/** Classes used by any page other than the home page's <main>, by the page generators, or set from JS. */
function sharedClasses() {
  return once('shared', () => {
    const set = new Set();
    const add = (list) => list.forEach((c) => set.add(c));
    for (const f of walkFiles(ROOT)) {
      const read = () => lf(fs.readFileSync(path.join(ROOT, f), 'utf8'));
      if (f === 'index.html' || f === 'scripts/check-home.js') continue;
      if (f.endsWith('.html') || f.startsWith('scripts/')) add(classAttrTokens(read()));
      else if (/^js\/[^/]+\.js$/.test(f)) {
        const src = read();
        add(classAttrTokens(src));
        // any word inside a string literal: className = '…', classList.toggle('…'), querySelector('.…')
        for (const m of src.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) add(words(m[1] || m[2] || m[3] || ''));
      }
    }
    const page = work('index.html');
    const i = page.indexOf('<main'), j = page.lastIndexOf('</main>');
    add(classAttrTokens(i < 0 || j < 0 ? page : page.slice(0, i) + page.slice(j)));
    return set;
  });
}

function deadClasses() {
  const shared = sharedClasses();
  const used = new Set(classAttrTokens(work('index.html')));
  const dead = new Set();
  for (const e of parseCss(withoutNw(work('css/style.css')))) {
    for (const c of allClassTokens(e.part)) if (!shared.has(c) && !used.has(c)) dead.add(c);
  }
  return [...dead].sort();
}

// ---------------------------------------------------------------- static checks

const CHECKS = [];
const check = (id, name, fn) => CHECKS.push({ id, name, fn });
const OPT_IN = new Set(['S18']); // run only when named with --only
/* t.pin(label, got, planned[, same]) is for what the page says rather than how it is built:
   wording, link targets, counts of tiles, questions and reviews. Before the Night Watch page
   is committed, got must equal planned (or same(got, planned) must hold). After that, the
   last commit is the reference, so a deliberate change fails only until it is committed. */
const PINNED = new Set(['S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9', 'S10', 'S11', 'S12']);

// Feature tile text: the design doc's appendix, verbatim.
const TILES = [
  ['Monthly Budget', "Income, expenses, and category limits with spending-pace marks that turn amber when you're ahead of the month. A bill calendar shows what's due and paid, and a safe-to-spend number replaces guesswork."],
  ['Debt Tracker', 'Crush every debt with Snowball, Avalanche, or your own payoff order. Due-date reminders and a Debt-Free Countdown built from your real payment pace.'],
  ['Bank Connections', 'Bring your own SimpleFIN or Teller credentials, or import a CSV statement from any bank. Nothing enters your budget until you approve it in the Review Inbox.'],
  ['The Bridge', 'Your net worth dashboard: accounts, history, and rise/drop tracking over a day, week, month, or quarter. Add live stock and crypto holdings (opt-in) and run Purchase Plans.'],
  ['Charts & Calculators', 'Compound interest, loan and mortgage amortization, refinance break-even, US take-home pay, currency exchange, and more. Try them all in your browser.'],
  ['Build Your Ark', 'A milestone journey for your finances: lay the keel, patch the hull, stock the galley. Quick-start budget templates get you moving.'],
  ["Captain's Course", 'All 24 lessons across five chapters, from good vs. bad debt to index funds, insurance, and estate basics. Read the course here.'],
  ['Receipts, Business & People', 'Encrypted receipt photos on any entry, a tax-time business report and CSV, and Settle Up to show who owes what each month.'],
  ['Partner Sync', "Pair with your partner's device and sync encrypted, directly over your own Wi-Fi. Mark an entry Private and it stays on your phone only."],
  ['App Lock & Privacy', 'Everything is stored encrypted on your device. Add a PIN gate on launch, block screenshots with Privacy Mode, and skip the sign-up entirely.'],
  ['Backups & Spreadsheets', 'Scheduled local auto-backups, tamper-evident encrypted exports, and a full Excel workbook with live formulas that round-trips back in.'],
  ['Widget & Search', 'Log an expense in one tap from a home-screen Quick Entry widget on iOS and Android, and find anything with global search.'],
];
const LARGE_CLASSES = [['nw-tile-wide'], ['nw-tile-narrow'], ['nw-tile-narrow'], ['nw-tile-wide', 'nw-tile-row']];
const MINI_TEXT = [
  ['Safe to spend', '$1,540', 'Groceries', '$412 / $600', 'Rent', '$1,200 / $1,200', 'Emergency Fund', '$3,150 / $5,000'],
  ['Snowball', 'Avalanche', 'Your own order', 'Car loan due in 3 days · $250 minimum'],
  ['Your phone', 'SimpleFIN or Teller'],
  ['7D', '30D', 'All'],
];

const THEMES_INTRO = 'From warm parchment to the deep sea, a 1998 desktop to a high-contrast lighthouse - pick the look that fits you, '
  + 'then mix it with Solid or Glass design styles, ambient backgrounds, and three layout density presets. Tap a theme to try it on this page.';

/** The section head every home section shares: eyebrow, title and (optionally) intro. */
function headOf(t, html, where, eyebrow, title) {
  const e = els(html, 'p', ['eyebrow', 'nw-eyebrow'])[0];
  if (!e) t.fail(where + ': no p.eyebrow.nw-eyebrow'); else t.pin(where + ' eyebrow', text(e.inner), eyebrow);
  const h = els(html, 'h2', ['nw-title'])[0];
  if (!h) t.fail(where + ': no h2.nw-title'); else t.pin(where + ' title', text(h.inner), title);
}
function sectionWith(t, W, id, classes) {
  const s = sectionById(W, id);
  if (!s) { t.fail('no section#' + id); return null; }
  for (const c of classes) if (!s.cls.includes(c)) t.fail('section#' + id + ' lacks class ' + c);
  return s;
}
const sameBlocks = (t, label, got, want) => {
  if (got.length !== want.length) return t.fail(label + ': found ' + got.length + ', HEAD has ' + want.length);
  got.forEach((g, i) => { if (flat(g) !== flat(want[i])) t.fail(label + ' ' + (i + 1) + ' differs from HEAD' + firstDiff(flat(g), flat(want[i]))); });
};

check('S1', 'frame', (t, { W, H }) => {
  const pieces = [['<head>', /<head>[\s\S]*?<\/head>/], ['<header class="site-header">', /<header class="site-header">[\s\S]*?<\/header>/],
    ['<footer class="site-footer">', /<footer class="site-footer">[\s\S]*?<\/footer>/]];
  for (const [label, re] of pieces) {
    const a = (re.exec(W) || [null])[0], b = (re.exec(H) || [null])[0];
    if (!a) t.fail(label + ' is missing'); else if (a !== b) t.fail(label + ' differs from HEAD' + firstDiff(a, b || ''));
  }
  const outside = (html) => { const i = html.indexOf('<main'), j = html.lastIndexOf('</main>'); return i < 0 || j < 0 ? null : [html.slice(0, i), html.slice(j)]; };
  const a = outside(W), b = outside(H);
  if (!a || !b) t.fail('no <main>…</main>');
  else {
    if (a[0] !== b[0]) t.fail('the text before <main> differs from HEAD' + firstDiff(a[0], b[0]));
    if (a[1] !== b[1]) t.fail('the text after </main> differs from HEAD' + firstDiff(a[1], b[1]));
  }
  for (const s of ['<a class="skip-link" href="#main">Skip to content</a>', '<div class="ambient" aria-hidden="true"></div>', '<script src="js/main.js"></script>']) {
    if (!W.includes(s)) t.fail('missing ' + s);
  }
});

const linkTargets = (html) => [...new Set([...html.matchAll(/<a\b[^>]*?\shref="([^"]*)"/g)].map((m) => m[1]))];
check('S2', 'links', (t, { W, H }) => {
  const was = linkTargets(H), now = new Set(linkTargets(W));
  const lost = was.filter((h) => !now.has(h));
  lost.forEach((h) => t.fail('link target lost: ' + h));
  t.note((was.length - lost.length) + " of HEAD's " + was.length + ' link targets kept; ' + now.size + ' distinct now');
});

check('S3', 'sections', (t, { W, WM }) => {
  const m = /<main\b[^>]*>/.exec(W);
  if (!m) return t.fail('no <main>');
  if (m[0] !== '<main id="main" class="nw">') t.fail('the main tag is ' + m[0] + ', want <main id="main" class="nw">');
  const secs = els(WM, 'section');
  const ids = secs.map((s) => attr(s.open, 'id')).filter(Boolean);
  t.pin('the section ids', ids.join(', '), 'features, screens, themes, mission, reviews, faq, download');
  for (const id of new Set(ids)) {
    const n = (W.match(new RegExp('\\sid="' + id + '"', 'g')) || []).length;
    if (n !== 1) t.fail('id="' + id + '" appears ' + n + ' times');
  }
  const first = secs.slice(0, 3).map((s) => (s.cls.includes('nw-hero') ? 'nw-hero' : s.cls.includes('nw-proof') ? 'nw-proof' : attr(s.open, 'id') ? '#' + attr(s.open, 'id') : '.' + s.cls[0]));
  if (first.join() !== 'nw-hero,nw-proof,#features') t.fail('main starts with [' + first.join(', ') + '], want [nw-hero, nw-proof, #features]');
});

check('S4', 'hero', (t, { W, WM, HM }) => {
  const hero = els(WM, 'section', ['nw-hero'])[0];
  if (!hero) t.fail('no section.nw-hero');
  else {
    if (!els(hero.inner, 'div', ['container', 'nw-hero-inner']).length) t.fail('no div.container.nw-hero-inner');
    const col = els(hero.inner, 'div', ['nw-hero-text'])[0], vis = els(hero.inner, 'div', ['nw-hero-visual'])[0];
    if (!col) t.fail('no div.nw-hero-text');
    if (!vis) t.fail('no div.nw-hero-visual');
    const c = col ? col.inner : '', v = vis ? vis.inner : '';

    const pill = els(c, 'a', ['nw-pill'])[0];
    if (!pill) t.fail('no a.nw-pill');
    else {
      t.pin('the pill link', attr(pill.open, 'href'), 'news.html#desktop-launch-2026-12-07');
      if (!els(pill.inner, 'span', ['nw-pill-tag']).length) t.fail('the pill has no span.nw-pill-tag');
      t.pin('the pill', text(pill.inner), 'New Now on Windows and Linux');
    }
    const h1 = els(c, 'h1')[0];
    if (!h1) t.fail('no h1 in the hero text');
    else {
      t.pin('the h1', text(h1.inner), 'Build your ark. Weather any storm.');
      const hl = els(h1.inner, 'span', ['highlight'])[0];
      if (!hl) t.fail('the h1 needs a span.highlight'); else t.pin('the highlighted word in the h1', text(hl.inner), 'storm');
    }
    const lede = els(c, 'p', ['nw-lede'])[0], want = firstText(HM, 'p', [['nw-lede'], ['hero-sub']]);
    if (!lede) t.fail('no p.nw-lede'); else if (text(lede.inner) !== want) t.fail('p.nw-lede text differs from HEAD');
    const actions = els(c, 'div', ['hero-actions'])[0];
    if (!actions) t.fail('no div.hero-actions');
    else {
      for (const [cls, href, label] of [['btn-primary', '#download', 'Get BudgetArk'], ['btn-ghost', '#features', 'Explore Features']]) {
        const a = els(actions.inner, 'a', ['btn', cls])[0];
        if (!a) t.fail('no a.btn.' + cls); else t.pin('a.btn.' + cls, text(a.inner) + ' -> ' + attr(a.open, 'href'), label + ' -> ' + href);
      }
    }
    const chips = els(c, 'ul', ['nw-chips'])[0];
    const chipText = chips ? els(chips.inner, 'li').map((li) => text(li.inner)) : [];
    if (!chips) t.fail('no ul.nw-chips'); else t.pin('ul.nw-chips', chipText.join(' | '), 'Offline-first & private | Free forever | No subscription | Sixteen themes');
    const plat = els(c, 'p', ['nw-platforms'])[0];
    if (!plat) t.fail('no p.nw-platforms'); else t.pin('p.nw-platforms', text(plat.inner), 'iOS · Android · Windows · Linux');

    const phones = els(v, 'img', ['nw-phone']);
    const wantPhones = [['assets/screen-budget.webp', 'BudgetArk Budget screen'], ['assets/screen-bridge.webp', 'BudgetArk The Bridge screen showing net worth']];
    if (phones.length !== 2) t.fail('found ' + phones.length + ' img.nw-phone, want 2');
    phones.slice(0, 2).forEach((img, i) => {
      const o = img.open;
      t.pin('img.nw-phone ' + (i + 1), [attr(o, 'src'), attr(o, 'width') + 'x' + attr(o, 'height'), attr(o, 'alt')].join(' | '), [wantPhones[i][0], '600x1304', wantPhones[i][1]].join(' | '));
    });
    if (phones[0] && attr(phones[0].open, 'fetchpriority') !== 'high') t.fail('the first img.nw-phone needs fetchpriority="high"');
    if (phones[1] && !phones[1].cls.includes('nw-phone-low')) t.fail('the second img.nw-phone needs class nw-phone-low');
    const sun = els(v, 'svg', ['nw-sunburst'])[0];
    if (!sun) t.fail('no svg.nw-sunburst');
    else {
      if (attr(sun.open, 'aria-hidden') !== 'true') t.fail('svg.nw-sunburst needs aria-hidden="true"');
      if (attr(sun.open, 'viewBox') !== '0 0 560 560' || !/<circle\b[^>]*\sr="190"/.test(sun.inner) || !/stroke-dasharray="3 46\.74"/.test(sun.inner)) t.fail('svg.nw-sunburst must be viewBox 0 0 560 560 with one circle r 190, stroke-dasharray "3 46.74"');
    }
  }
  const h1s = els(WM, 'h1').length;
  if (h1s !== 1) t.fail(h1s + ' h1 elements in <main>, want 1');
  for (const s of ['hero-logo', 'phone-frame', 'mock-']) if (W.includes(s)) t.fail('"' + s + '" is still in the file');
});

check('S5', 'proof', (t, { W, WM, HM }) => {
  const sec = els(WM, 'section', ['nw-proof'])[0];
  if (!sec) t.fail('no section.nw-proof');
  else {
    if (!sec.cls.includes('nw-band')) t.fail('section.nw-proof lacks class nw-band');
    t.pin('the aria-label of section.nw-proof', attr(sec.open, 'aria-label'), 'BudgetArk at a glance');
    const list = els(sec.inner, 'ul', ['container', 'nw-proof-list'])[0];
    if (!list) t.fail('no ul.container.nw-proof-list');
    const items = list ? els(list.inner, 'li') : [];
    t.pin('the number of proof items', items.length, 3);
    const nums = els(sec.inner, 'span', ['nw-proof-num']).map((e) => text(e.inner));
    t.pin('.nw-proof-num', nums.join(' | '), '$0 | 0 servers | 0 sign-ups');
    const labels = els(sec.inner, 'span', ['nw-proof-label']).map((e) => text(e.inner));
    let want = els(HM, 'span', ['nw-proof-label']);
    if (!want.length) want = els(HM, 'span', ['pillar-label']);
    want = want.map((e) => text(e.inner));
    if (labels.join('|') !== want.join('|')) t.fail('.nw-proof-label texts differ from HEAD: [' + labels.join(' | ') + ']');
  }
  if (W.includes('pillar')) t.fail('"pillar" is still in the file');
});

check('S6', 'features', (t, { W, HM }) => {
  const sec = sectionWith(t, W, 'features', ['nw-section']);
  if (sec) {
    if (!els(sec.inner, 'div', ['nw-head']).length) t.fail('#features: no div.nw-head');
    headOf(t, sec.inner, '#features', "WHAT'S ON BOARD", 'Everything you need for the voyage');
    const hs = sectionById(HM, 'features');
    const intro = els(sec.inner, 'p', ['nw-intro'])[0], want = hs ? firstText(hs.inner, 'p', [['nw-intro'], ['section-sub']]) : null;
    if (!intro) t.fail('#features: no p.nw-intro'); else if (text(intro.inner) !== want) t.fail('#features: p.nw-intro text differs from HEAD');
    const ul = els(sec.inner, 'ul', ['nw-tiles'])[0];
    if (!ul) t.fail('no ul.nw-tiles');
    const tiles = ul ? els(ul.inner, 'li', ['nw-tile']) : [];
    t.pin('the number of feature tiles', tiles.length, 12);
    tiles.forEach((li, i) => {
      const [title, copy] = TILES[i] || [], where = 'tile ' + (i + 1);
      const h3 = els(li.inner, 'h3')[0];
      if (!h3) return t.fail(where + ': no h3');
      t.pin(where + ' title', text(h3.inner), title);
      const large = i < 4;
      const body = large ? (els(li.inner, 'div', ['nw-tile-text'])[0] || { inner: '' }).inner : li.inner;
      const p = els(body, 'p')[0];
      if (!p) t.fail(where + ': no paragraph'); else t.pin(where + ' text', text(p.inner), copy);
      if (large) {
        for (const c of ['nw-card', ...LARGE_CLASSES[i]]) if (!li.cls.includes(c)) t.fail(where + ': lacks class ' + c);
        if (!els(li.inner, 'div', ['nw-tile-text']).length) t.fail(where + ': no div.nw-tile-text');
        const mini = els(li.inner, 'div', ['nw-mini'])[0];
        if (!mini || attr(mini.open, 'aria-hidden') !== 'true') t.fail(where + ': needs div.nw-mini[aria-hidden="true"]');
        else {
          // The mini UI is a picture of the app, hidden from screen readers. A sentence that says
          // something about the product belongs outside it, where everyone gets it.
          if (/<p\b/.test(mini.inner)) t.fail(where + ': a paragraph sits inside the aria-hidden mini UI, so screen readers skip it; move it out');
          t.pin(where + ' mini UI', text(mini.inner.replace(/></g, '> <')), MINI_TEXT[i], (shown, parts) => parts.every((s) => shown.includes(s)));
        }
      } else {
        if (!li.cls.includes('nw-tile-small')) t.fail(where + ': lacks class nw-tile-small');
        if (li.cls.includes('nw-card')) t.fail(where + ': small tiles are outline-only, drop nw-card');
        const icon = els(li.inner, 'svg', ['nw-icon'])[0];
        if (!icon || attr(icon.open, 'aria-hidden') !== 'true') t.fail(where + ': needs svg.nw-icon[aria-hidden="true"]');
      }
    });
    tiles.forEach((li, i) => t.pin('tile ' + (i + 1) + ' links', els(li.inner, 'a').map((a) => attr(a.open, 'href')).join(' '), { 4: 'calculators.html', 6: 'course.html' }[i] || ''));
    const all = sec.inner;
    const fills = els(all, 'div', ['nw-bar-fill']).map((e) => (attr(e.open, 'style') || '') + (e.cls.includes('is-full') ? ' is-full' : '') + (e.cls.includes('is-goal') ? ' is-goal' : ''));
    t.pin('the budget bars', fills.join(' | '), 'width: 69% | width: 100% is-full | width: 63% is-goal');
    t.pin('the number of div.nw-bar-row', els(all, 'div', ['nw-bar-row']).length, 3);
    for (const c of ['nw-safe', 'nw-bars', 'nw-reminder', 'nw-link']) if (!els(all, 'div', [c]).length) t.fail('no div.' + c);
    for (const c of ['nw-safe-label', 'nw-safe-num', 'nw-wire']) if (!els(all, 'span', [c]).length) t.fail('no span.' + c);
    if (els(all, 'span', ['nw-node']).length !== 2) t.fail('want 2 span.nw-node');
    const note = els(all, 'p', ['nw-note'])[0];
    if (!note) t.fail('no p.nw-note'); else t.pin('p.nw-note', text(note.inner), 'Direct over HTTPS to the provider you choose. No BudgetArk server in between.');
    const on = els(all, 'span', ['nw-pill-opt', 'is-on']).map((e) => text(e.inner));
    t.pin('the selected pills', on.join(' | '), 'Snowball | 30D');
    t.pin('the number of span.nw-pill-opt', els(all, 'span', ['nw-pill-opt']).length, 6);
    const chart = els(all, 'svg', ['nw-chart'])[0];
    if (!chart || attr(chart.open, 'viewBox') !== '0 0 280 96') t.fail('no svg.nw-chart with viewBox "0 0 280 96"');
    else {
      t.pin('the chart paths', [...chart.inner.matchAll(/\sd="([^"]*)"/g)].map((m) => m[1]).join(' | '), 'M0 95.5h280M0 64h280M0 32h280 | M6 80 L44 73 L82 77 L120 58 L158 61 L196 39 L234 33 L272 12');
      if (!/<circle\b[^>]*class="nw-chart-dot"/.test(chart.inner) && !/<circle\b[^>]*nw-chart-dot/.test(chart.inner)) t.fail('no circle.nw-chart-dot');
    }
  }
  for (const s of ['feature-card', 'feature-icon']) if (W.includes(s)) t.fail('"' + s + '" is still in the file');
});

check('S7', 'screens', (t, { W, HM }) => {
  const sec = sectionWith(t, W, 'screens', ['nw-section', 'nw-band']);
  if (!sec) return;
  if (!els(sec.inner, 'div', ['nw-head']).length) t.fail('#screens: no div.nw-head');
  headOf(t, sec.inner, '#screens', 'ON DECK', 'The real thing');
  const hs = sectionById(HM, 'screens');
  const intro = els(sec.inner, 'p', ['nw-intro'])[0], want = hs ? firstText(hs.inner, 'p', [['nw-intro'], ['section-sub']]) : null;
  if (!intro) t.fail('#screens: no p.nw-intro'); else if (text(intro.inner) !== want) t.fail('#screens: p.nw-intro text differs from HEAD');
  if (!els(sec.inner, 'ul', ['shots-grid']).length) t.fail('#screens: no ul.shots-grid');
  sameBlocks(t, 'figure.shot', els(sec.inner, 'figure', ['shot']).map((e) => e.outer), hs ? els(hs.inner, 'figure', ['shot']).map((e) => e.outer) : []);
});

check('S8', 'themes', (t, { W, HM }) => {
  const sec = sectionWith(t, W, 'themes', ['nw-section']);
  if (!sec) return;
  if (sec.cls.includes('nw-band')) t.fail('#themes sits on the page ground, drop nw-band');
  if (!els(sec.inner, 'div', ['container', 'nw-split']).length) t.fail('#themes: no div.container.nw-split');
  if (!els(sec.inner, 'div', ['nw-split-side']).length) t.fail('#themes: no div.nw-split-side');
  headOf(t, sec.inner, '#themes', 'MAKE IT YOURS', 'Sixteen themes. Your colors.');
  const hs = sectionById(HM, 'themes');
  const intro = els(sec.inner, 'p', ['nw-intro'])[0];
  // The cards sit beside this text on a wide screen and under it on a phone, so it names no side.
  if (!intro) t.fail('#themes: no p.nw-intro'); else t.pin('#themes intro', text(intro.inner), THEMES_INTRO);
  const grid = els(sec.inner, 'div', ['theme-grid'])[0];
  if (!grid) return t.fail('#themes: no div.theme-grid');
  const cards = els(grid.inner, 'button', ['theme-card']);
  if (cards.length !== THEMES.length) t.fail(cards.length + ' theme cards, but THEMES at the top of this file lists ' + THEMES.length);
  sameBlocks(t, 'button.theme-card', cards.map((e) => e.outer), hs ? els(hs.inner, 'button', ['theme-card']).map((e) => e.outer) : []);
});

check('S9', 'mission', (t, { W, HM }) => {
  const sec = sectionWith(t, W, 'mission', ['nw-section', 'nw-band']);
  if (!sec) return;
  if (!els(sec.inner, 'div', ['container', 'nw-split']).length) t.fail('#mission: no div.container.nw-split');
  if (!els(sec.inner, 'div', ['nw-split-side']).length) t.fail('#mission: no div.nw-split-side');
  headOf(t, sec.inner, '#mission', 'OUR MISSION', 'Why BudgetArk exists');
  const hs = sectionById(HM, 'mission');
  const fig = els(sec.inner, 'figure', ['nw-quote'])[0];
  if (!fig) return t.fail('#mission: no figure.nw-quote');
  const q = els(fig.inner, 'blockquote')[0], cite = els(fig.inner, 'figcaption', ['nw-cite'])[0];
  const wantQ = hs ? firstText(hs.inner, 'blockquote', [null]) : null;
  const wantC = hs ? firstText(hs.inner, 'figcaption', [['nw-cite'], ['mission-cite']]) : null;
  if (!q) t.fail('#mission: no blockquote in figure.nw-quote'); else if (text(q.inner) !== wantQ) t.fail('#mission: the quote differs from HEAD');
  if (!cite) t.fail('#mission: no figcaption.nw-cite'); else if (text(cite.inner) !== wantC) t.fail('#mission: the attribution differs from HEAD');
});

/** HEAD's three reviews, from the old download block or from the new #reviews section. */
function headReviews(HM) {
  const sec = sectionById(HM, 'reviews');
  if (sec) {
    const figs = els(sec.inner, 'figure', ['nw-review']);
    return figs.map((f) => ({ quote: (els(f.inner, 'blockquote')[0] || { inner: '' }).inner, cite: (els(f.inner, 'figcaption')[0] || { inner: '' }).inner }));
  }
  const quotes = els(HM, 'blockquote', ['proof-quote']), cites = els(HM, 'p', ['proof-cite']);
  return quotes.map((q, i) => ({ quote: q.inner, cite: cites[i] ? cites[i].inner : '' }));
}
check('S10', 'reviews', (t, { W, HM }) => {
  const sec = sectionWith(t, W, 'reviews', ['nw-section']);
  if (sec) {
    if (!els(sec.inner, 'div', ['nw-head']).length) t.fail('#reviews: no div.nw-head');
    headOf(t, sec.inner, '#reviews', 'WORD FROM THE CREW', 'What builders are saying');
    const rating = els(sec.inner, 'p', ['nw-rating'])[0];
    if (!rating) t.fail('#reviews: no p.nw-rating');
    else {
      const wantRating = firstText(HM, 'p', [['nw-rating'], ['proof-rating']]);
      if (text(rating.inner) !== wantRating) t.fail('p.nw-rating reads "' + text(rating.inner) + '", the last commit has "' + wantRating + '"');
      const stars = els(rating.inner, 'span', ['nw-stars'])[0];
      if (!stars || attr(stars.open, 'aria-hidden') !== 'true') t.fail('p.nw-rating needs span.nw-stars[aria-hidden="true"]');
    }
    const ul = els(sec.inner, 'ul', ['nw-reviews'])[0];
    if (!ul) t.fail('#reviews: no ul.nw-reviews');
    const figs = els(sec.inner, 'figure', ['nw-review', 'nw-card']);
    const want = headReviews(HM);
    if (!figs.length || figs.length !== want.length) t.fail(figs.length + ' figure.nw-review.nw-card, the last commit has ' + want.length + ' reviews');
    const src = ['App Store', 'App Store', 'GitHub'];
    figs.forEach((f, i) => {
      const where = 'review ' + (i + 1), w = want[i] || { quote: '', cite: '' };
      const q = els(f.inner, 'blockquote')[0];
      if (!q) t.fail(where + ': no blockquote'); else if (text(q.inner) !== text(w.quote)) t.fail(where + ': the quote differs from HEAD');
      const cap = els(f.inner, 'figcaption', ['nw-cite'])[0];
      if (!cap) t.fail(where + ': no figcaption.nw-cite');
      else {
        const link = (/<a\b[^>]*>[\s\S]*?<\/a>/.exec(w.cite) || [''])[0];
        if (!link || !cap.inner.includes(link)) t.fail(where + ': the attribution must keep HEAD\'s link ' + link.slice(0, 80));
        if (text(cap.inner) !== text(w.cite).replace(/^- /, '')) t.fail(where + ': the attribution reads "' + text(cap.inner) + '"');
      }
      const top = els(f.inner, 'div', ['nw-review-top'])[0];
      if (!top) return t.fail(where + ': no div.nw-review-top');
      const stars = els(top.inner, 'span', ['nw-stars']);
      t.pin(where + ': the number of span.nw-stars', stars.length, [1, 1, 0][i]);
      if (stars[0] && attr(stars[0].open, 'aria-hidden') !== 'true') t.fail(where + ': span.nw-stars needs aria-hidden="true"');
      const from = els(top.inner, 'span', ['nw-review-src'])[0];
      if (!from) t.fail(where + ': no span.nw-review-src'); else t.pin(where + ' source', text(from.inner), src[i]);
    });
  }
  const m = /sailors/i.exec(W);
  if (m) t.fail('"' + m[0] + '" is still in the file');
});

check('S11', 'faq', (t, { W, HM }) => {
  const sec = sectionWith(t, W, 'faq', ['nw-section', 'nw-band']);
  if (!sec) return;
  headOf(t, sec.inner, '#faq', 'QUESTIONS FROM THE DOCK', 'Frequently asked');
  const cols = els(sec.inner, 'div', ['nw-faq-cols'])[0];
  if (!cols) return t.fail('#faq: no div.nw-faq-cols');
  const lists = els(cols.inner, 'div', ['faq-list']);
  const sizes = lists.map((l) => els(l.inner, 'details').length);
  t.pin('the FAQ entries per column', sizes.join(' + '), '6 + 5');
  const hs = sectionById(HM, 'faq');
  sameBlocks(t, 'details', els(cols.inner, 'details').map((e) => e.outer), hs ? els(hs.inner, 'details').map((e) => e.outer) : []);
  t.pin('the number of <details> in the file', (W.match(/<details\b/g) || []).length, 11);
});

check('S12', 'download', (t, { W, HM }) => {
  const sec = sectionWith(t, W, 'download', ['nw-section']);
  if (sec) {
    for (const c of ['cta', 'section']) if (sec.cls.includes(c)) t.fail('section#download still has class ' + c);
    if (sec.inner.includes('cta-inner')) t.fail('#download still uses cta-inner');
    const panel = els(sec.inner, 'div', ['nw-download', 'nw-card'])[0];
    if (!panel) t.fail('#download: no div.nw-download.nw-card');
    const p = panel ? panel.inner : '';
    const hs = sectionById(HM, 'download');
    const h2 = els(p, 'h2', ['nw-title'])[0];
    if (!h2) t.fail('#download: no h2.nw-title'); else t.pin('#download title', text(h2.inner), 'Ready to come aboard?');
    const line = els(p, 'p')[0], wantLine = hs ? text((els(hs.inner, 'p')[0] || { inner: '' }).inner) : null;
    if (!line || text(line.inner) !== wantLine) t.fail('#download: the availability sentence differs from HEAD');
    if (!els(p, 'div', ['store-buttons']).length) t.fail('#download: no div.store-buttons');
    const btns = els(p, 'a', ['store-btn']);
    if (!btns.length) t.fail('#download: no a.store-btn');
    sameBlocks(t, 'a.store-btn', btns.map((e) => e.outer), hs ? els(hs.inner, 'a', ['store-btn']).map((e) => e.outer) : []);
    const sup = els(p, 'p', ['nw-support'])[0], wantSup = hs ? firstText(hs.inner, 'p', [['nw-support'], ['cta-support']]) : null;
    if (!sup) t.fail('#download: no p.nw-support');
    else {
      if (text(sup.inner) !== wantSup) t.fail('#download: the support line differs from HEAD');
      if (!els(sup.inner, 'a').some((a) => attr(a.open, 'href') === 'support.html')) t.fail('#download: p.nw-support must link to support.html');
    }
  }
  const old = [...new Set(classAttrTokens(W).filter((c) => /^proof(-|$)/.test(c)))]; // the new band's classes are nw-proof-*
  if (old.length) t.fail('old review classes are still in the file: ' + old.join(', '));
});

check('S13', 'headings', (t, { WM }) => {
  const hs = [...WM.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/g)].map((m) => ({ level: +m[1], label: text(m[2]) }));
  const h1 = hs.filter((h) => h.level === 1).length;
  if (h1 !== 1) t.fail(h1 + ' h1 in <main>, want 1');
  hs.forEach((h, i) => { if (i && h.level > hs[i - 1].level + 1) t.fail('h' + h.level + ' "' + h.label + '" follows an h' + hs[i - 1].level); });
  for (const s of els(WM, 'section')) {
    const id = attr(s.open, 'id');
    if (!id) continue;
    const n = (s.inner.match(/<h2\b/g) || []).length;
    if (n !== 1) t.fail('section#' + id + ' has ' + n + ' h2, want 1');
  }
});

check('S14', 'no-emoji', (t, { WM }) => {
  const found = [...WM.matchAll(/\p{Emoji_Presentation}|\uFE0F/gu)];
  if (found.length) {
    const m = found[0];
    t.fail(found.length + ' emoji inside <main>, the first near "' + WM.slice(Math.max(0, m.index - 30), m.index + 12).replace(/\s+/g, ' ') + '"');
  }
});

// Every CSS color name. In the Night Watch block a color must be a theme variable.
const COLOR_NAMES = ('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood '
  + 'cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey '
  + 'darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey '
  + 'darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite '
  + 'gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon '
  + 'lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue '
  + 'lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid '
  + 'mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin '
  + 'navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff '
  + 'peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver '
  + 'skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow '
  + 'yellowgreen').split(' ');
const COLOR_LITERAL = new RegExp('#[0-9a-fA-F]{3,8}\\b|\\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\\(|\\bcolor\\((?!\\s*from\\b)|(?<![\\w-])(?:' + COLOR_NAMES.join('|') + ')(?![\\w-])', 'i');

check('S15', 'css-block', (t, { WCSS }) => {
  if (!WCSS.includes(NW_START)) return t.fail('css/style.css has no "' + NW_START + '" comment');
  const b = nwBlock(WCSS);
  if (!b) return t.fail('the Night Watch block must sit before "' + NW_END + '"');
  const rules = parseCss(b.text);
  if (!rules.length) t.fail('the Night Watch block is empty');
  for (const r of rules) if (!/\.nw[\w-]*/.test(noAttrs(r.part))) t.fail('selector without an nw class: ' + (r.context ? r.context + ' ' : '') + r.part);
  for (const full of new Set(rules.map((r) => r.body))) {
    const body = full.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""'); // a quoted string (content: "…") is not a color
    const m = COLOR_LITERAL.exec(body);
    if (m) t.fail('color literal "' + m[0] + '" in: ' + body.slice(Math.max(0, m.index - 40), m.index + 24));
  }
  t.note(rules.length + ' selectors');
});

check('S16', 'css-shared', (t, { WCSS, HCSS }) => {
  const shared = sharedClasses();
  const pick = (css) => { // the rules that can match an element on some other page
    const out = [];
    for (const e of parseCss(withoutNw(css))) {
      for (const part of expandIs(e.part)) {
        if (classTokens(part).every((c) => shared.has(c))) out.push((e.context ? e.context + ' | ' : '') + part + ' { ' + e.body + ' }');
      }
    }
    return out;
  };
  const a = pick(HCSS), b = pick(WCSS);
  if (a.length === b.length && a.every((k, i) => k === b[i])) return t.note(a.length + ' shared rules unchanged');
  const count = (list) => { const m = new Map(); for (const k of list) m.set(k, (m.get(k) || 0) + 1); return m; };
  const ca = count(a), cb = count(b);
  const short = (k) => (k.length > 150 ? k.slice(0, 147) + '...' : k);
  let any = false;
  for (const [k, n] of ca) if ((cb.get(k) || 0) < n) { any = true; t.fail('changed or removed since HEAD: ' + short(k)); }
  for (const [k, n] of cb) if ((ca.get(k) || 0) < n) { any = true; t.fail('added or changed: ' + short(k)); }
  if (!any) {
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    t.fail('shared rules were reordered, starting at: ' + short(b[i] || a[i]));
  }
});

check('S17', 'css-fallback', (t, { WCSS }) => {
  const b = nwBlock(WCSS);
  if (!b) return t.fail('no Night Watch block in css/style.css');
  const rules = parseCss(b.text);
  const decls = rules.filter((r) => r.part === '.nw' && r.context === '').flatMap((r) => r.body.split(';')).map((d) => d.trim()).filter(Boolean);
  for (const name of ['--nw-ink', '--nw-head', '--nw-body', '--nw-soft', '--nw-accent', '--nw-gold', '--nw-green']) {
    const d = decls.find((x) => x.startsWith(name + ':'));
    if (!d) t.fail(name + ' is not declared in a plain .nw rule (outside @supports)');
    else if (d.includes('color-mix')) t.fail(name + ' has no fallback: its plain .nw value uses color-mix');
  }
  // Anywhere in the block, color-mix() belongs inside @supports: a browser without it drops
  // the whole declaration, and the text would take whatever color it inherits.
  for (const r of rules) if (!r.context.includes('@supports') && r.body.includes('color-mix(')) t.fail('color-mix() outside @supports, so it has no fallback: ' + r.part);
});

check('S18', 'tree', (t) => {
  const ok = (p) => ['index.html', 'css/style.css', 'README.md', 'scripts/check-home.js'].includes(p) || p.startsWith('docs/');
  for (const line of git(['status', '--porcelain']).split('\n').filter(Boolean)) {
    const p = line.slice(3).split(' -> ').pop().replace(/^"|"$/g, '');
    if (!ok(p)) t.fail('another file is changed: ' + p + ' (' + line.slice(0, 2).trim() + ')');
  }
});

check('S19', 'targets', (t, { W }) => {
  const all = [...new Set([...W.matchAll(/\shref="([^"]*)"/g)].map((m) => m[1]))];
  let n = 0;
  for (const h of all) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(h) || h.startsWith('//')) continue;
    n++;
    const hash = h.indexOf('#');
    const file = decodeURIComponent((hash < 0 ? h : h.slice(0, hash)).split('?')[0]);
    const frag = hash < 0 ? '' : h.slice(hash + 1);
    const full = path.join(ROOT, file);
    if (file && !(fs.existsSync(full) && fs.statSync(full).isFile())) { t.fail('href="' + h + '": no such file'); continue; }
    if (!frag) continue;
    const html = !file || file === 'index.html' ? W : /\.html?$/.test(file) ? lf(fs.readFileSync(full, 'utf8')) : null;
    if (html && !new RegExp('\\sid="' + escapeRe(frag) + '"').test(html)) t.fail('href="' + h + '": no id="' + frag + '" in ' + (file || 'index.html'));
  }
  t.note(n + ' local targets');
});

// ---------------------------------------------------------------- browser checks

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff' };

/** Serve a folder on a free local port. */
function serve(dir) {
  const root = path.resolve(dir);
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let p;
      try { p = decodeURIComponent(req.url.split('?')[0]); } catch (e) { p = '/'; }
      if (p.endsWith('/')) p += 'index.html';
      const file = path.join(root, p);
      if (!(file === root || file.startsWith(root + path.sep)) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(file).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, url: 'http://127.0.0.1:' + srv.address().port }));
  });
}

/** An 8-bit RGB or RGBA PNG (what the browser's screenshots are) as raw rows; null for any other kind. */
function decodePng(buf) {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47 || buf.toString('latin1', 12, 16) !== 'IHDR') return null;
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20), bpp = buf[25] === 6 ? 4 : buf[25] === 2 ? 3 : 0;
  if (buf[24] !== 8 || !bpp || buf[28] !== 0) return null;
  const parts = [];
  for (let o = 8; o + 8 <= buf.length;) {
    const len = buf.readUInt32BE(o);
    if (buf.toString('latin1', o + 4, o + 8) === 'IDAT') parts.push(buf.subarray(o + 8, o + 8 + len));
    o += 12 + len;
  }
  let raw;
  try { raw = zlib.inflateSync(Buffer.concat(parts)); } catch (e) { return null; }
  const stride = w * bpp, step = stride + 1;
  if (raw.length !== step * h) return null;
  for (let y = 0; y < h; y++) { // undo each row's filter in place
    const row = y * step + 1, up = row - step, f = raw[row - 1];
    if (f === 0) continue;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? raw[row + x - bpp] : 0, b = y ? raw[up + x] : 0;
      let add;
      if (f === 1) add = a;
      else if (f === 2) add = b;
      else if (f === 3) add = (a + b) >> 1;
      else {
        const c = x >= bpp && y ? raw[up + x - bpp] : 0, p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      raw[row + x] = (raw[row + x] + add) & 255;
    }
  }
  return { w, h, bpp, stride, step, raw };
}

/* Two captures of one unchanged page are not always bit-identical: on a very tall page the
   rasterizer can leave a few hundred pixels one step (1/255) apart. That is not a change. */
const RASTER_NOISE = 2;
/** null when two full-page screenshots show the same page, else what differs. */
function renderChanged(before, after) {
  if (before.equals(after)) return null;
  const a = decodePng(before), b = decodePng(after);
  if (!a || !b || a.bpp !== b.bpp) return 'the screenshots differ';
  if (a.w !== b.w || a.h !== b.h) return 'the page is ' + b.w + 'x' + b.h + 'px, was ' + a.w + 'x' + a.h + 'px';
  let count = 0, first = -1;
  for (let y = 0; y < a.h; y++) {
    const row = y * a.step + 1;
    if (a.raw.compare(b.raw, row, row + a.stride, row, row + a.stride) === 0) continue;
    for (let x = 0; x < a.stride; x += a.bpp) {
      let off = 0;
      for (let k = 0; k < a.bpp; k++) off = Math.max(off, Math.abs(a.raw[row + x + k] - b.raw[row + x + k]));
      if (off > RASTER_NOISE) { count++; if (first < 0) first = y; }
    }
  }
  return count ? count + ' pixels differ, the first ' + first + 'px down the page' : null;
}

/** The site as of the last commit, written to a temp folder (no worktree, no stash). */
function exportHead() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'budgetark-check-head-'));
  for (const f of git(['ls-tree', '-r', '--name-only', '-z', 'HEAD']).split('\0').filter(Boolean)) {
    if (f.startsWith('.github/') || f.startsWith('docs/')) continue;
    const out = path.join(dir, f);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, execFileSync('git', ['cat-file', 'blob', 'HEAD:' + f], { cwd: ROOT, maxBuffer: 1 << 28 }));
  }
  return dir;
}

// A browser that was just stopped can hold its files for a moment, so retry for a few seconds.
const rmrf = (p) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 30, retryDelay: 100 }); } catch (e) { /* leave it to the system's temp cleanup */ } };

class Cdp {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.waiters = new Map(); this.gone = null;
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(p.method + ': ' + msg.error.message)); else p.resolve(msg.result);
      } else if (msg.method) {
        const set = this.waiters.get((msg.sessionId || '') + '|' + msg.method);
        if (set) for (const w of [...set]) w.done(msg.params);
      }
    });
    // The browser crashed or was closed: everything still waiting fails now, not never.
    const lost = () => {
      if (this.gone) return;
      this.gone = 'the browser closed the connection';
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error(p.method + ': ' + this.gone)); }
      this.pending.clear();
      for (const set of this.waiters.values()) for (const w of [...set]) w.fail(new Error(this.gone));
    };
    ws.addEventListener('close', lost);
    ws.addEventListener('error', lost);
  }
  send(method, params = {}, sessionId, ms = 120000) {
    if (this.gone) return Promise.reject(new Error(method + ': ' + this.gone));
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(method + ': no answer from the browser in ' + ms / 1000 + 's')); }, ms);
      this.pending.set(id, { resolve, reject, method, timer });
      try { this.ws.send(JSON.stringify(Object.assign({ id, method, params }, sessionId ? { sessionId } : {}))); } catch (e) {
        clearTimeout(timer); this.pending.delete(id); reject(new Error(method + ': ' + e.message));
      }
    });
  }
  once(method, sessionId, ms = 30000) {
    const p = new Promise((resolve, reject) => {
      const key = (sessionId || '') + '|' + method;
      const set = this.waiters.get(key) || new Set();
      this.waiters.set(key, set);
      const w = {
        done: (v) => { clearTimeout(timer); set.delete(w); resolve(v); },
        fail: (e) => { clearTimeout(timer); set.delete(w); reject(e); },
      };
      const timer = setTimeout(() => w.fail(new Error('timed out waiting for ' + method)), ms);
      set.add(w);
    });
    p.catch(() => {}); // a caller that stops waiting (the navigation itself failed) must not crash the run later
    return p;
  }
}

const LIVE = new Set(); // browsers this run started and has not closed yet

async function launchBrowser() {
  const found = [process.env.BROWSER,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
  ].filter((p) => p && fs.existsSync(p));
  if (!found.length) throw new Error('no Edge or Chrome found; set BROWSER to the path of one');
  let last;
  for (const exe of found) {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'budgetark-check-profile-'));
    const child = spawn(exe, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run',
      '--no-default-browser-check', '--hide-scrollbars', '--disable-extensions', '--disable-background-networking',
      '--disable-component-update', '--disable-sync', '--disable-default-apps', '--mute-audio',
      '--force-color-profile=srgb', '--force-device-scale-factor=1', 'about:blank'], { stdio: 'ignore' });
    const b = { exe, child, profile, ws: null, cdp: null };
    LIVE.add(b);
    try {
      const portFile = path.join(profile, 'DevToolsActivePort');
      let lines = [];
      for (let i = 0; i < 200 && lines.length < 2; i++) {
        await sleep(100);
        if (child.exitCode !== null) throw new Error('the browser exited with code ' + child.exitCode);
        if (fs.existsSync(portFile)) lines = fs.readFileSync(portFile, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
      }
      if (lines.length < 2) throw new Error('the browser did not open a DevTools port');
      b.ws = new WebSocket('ws://127.0.0.1:' + lines[0] + lines[1]);
      await new Promise((resolve, reject) => {
        b.ws.addEventListener('open', resolve, { once: true });
        b.ws.addEventListener('error', () => reject(new Error('cannot connect to the DevTools port')), { once: true });
      });
      b.cdp = new Cdp(b.ws);
      return b;
    } catch (e) {
      last = new Error(path.basename(exe) + ': ' + e.message);
      await closeBrowser(b);
    }
  }
  throw last;
}

/** Stop the browser this script started (by its own process id) and delete its temp profile. */
async function closeBrowser(b) {
  LIVE.delete(b);
  if (b.cdp) { try { await Promise.race([b.cdp.send('Browser.close'), sleep(3000)]); } catch (e) { /* already gone */ } }
  if (b.ws) { try { b.ws.close(); } catch (e) { /* ignore */ } }
  for (let i = 0; i < 30 && b.child.exitCode === null; i++) await sleep(100);
  if (b.child.exitCode === null) {
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(b.child.pid), '/T', '/F'], { stdio: 'ignore' });
      else b.child.kill('SIGKILL');
    } catch (e) { /* already gone */ }
    await sleep(300);
  }
  rmrf(b.profile);
}

async function newPage(cdp) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const s = (method, params) => cdp.send(method, params, sessionId);
  await s('Page.enable');
  await s('Runtime.enable');
  await s('Emulation.setFocusEmulationEnabled', { enabled: true });
  let themeScript = null;
  const page = {
    send: s, width: 1280, js: true,
    async size(width, height = 800) {
      page.width = width;
      await s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    },
    /** theme: an id to store before the page's own scripts run, or null to leave storage empty. */
    async load(url, { theme = DEFAULT_THEME, width = 1280, height = 800, js = true } = {}) {
      await page.size(width, height);
      page.js = js;
      await s('Emulation.setScriptExecutionDisabled', { value: !js });
      if (themeScript) await s('Page.removeScriptToEvaluateOnNewDocument', { identifier: themeScript });
      const key = JSON.stringify(THEME_KEY);
      const source = 'try{' + (theme === null ? 'localStorage.removeItem(' + key + ')' : 'localStorage.setItem(' + key + ',' + JSON.stringify(theme) + ')') + '}catch(e){}';
      themeScript = (await s('Page.addScriptToEvaluateOnNewDocument', { source })).identifier;
      const loaded = cdp.once('Page.loadEventFired', sessionId);
      const nav = await s('Page.navigate', { url });
      if (nav.errorText) throw new Error('cannot open ' + url + ': ' + nav.errorText);
      await loaded;
      await page.settle();
    },
    /** Wait for fonts and two frames. With scripts off, timers in the page do not run, so wait here. */
    async settle() {
      if (page.js) {
        await page.eval(() => document.fonts.ready.then(() => new Promise((resolve) => {
          let done = false;
          const fin = () => { if (!done) { done = true; resolve(true); } };
          requestAnimationFrame(() => requestAnimationFrame(fin));
          setTimeout(fin, 800);
        })));
      } else {
        for (let i = 0; i < 30; i++) { if (await page.eval(() => document.fonts.status === 'loaded')) break; await sleep(100); }
        await sleep(250);
      }
    },
    async eval(fn, ...args) {
      const expression = '(' + fn.toString() + ')(' + args.map((a) => JSON.stringify(a)).join(',') + ')';
      const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error('in the page: ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text));
      return r.result.value;
    },
    async key(key, code) {
      for (const type of ['keyDown', 'keyUp']) await s('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
    },
    async click(x, y) {
      for (const type of ['mousePressed', 'mouseReleased']) await s('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    },
    /** Full-page PNG. `stretch` makes the window as tall as the page first, so fixed backdrops cover all of it. */
    async shot(file, stretch) {
      await page.eval(() => Promise.all([...document.images].map((img) => {
        img.loading = 'eager';
        return img.complete ? null : new Promise((r) => { img.addEventListener('load', r); img.addEventListener('error', r); });
      })));
      await page.settle();
      let size = (await s('Page.getLayoutMetrics')).cssContentSize;
      if (stretch) {
        await s('Emulation.setDeviceMetricsOverride', { width: page.width, height: Math.ceil(size.height), deviceScaleFactor: 1, mobile: false });
        await sleep(350); // js/main.js redraws the backdrop 200ms after a resize
        await page.settle();
        size = (await s('Page.getLayoutMetrics')).cssContentSize;
      }
      const r = await s('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: Math.max(page.width, Math.ceil(size.width)), height: Math.ceil(size.height), scale: 1 } });
      const buf = Buffer.from(r.data, 'base64');
      if (file) fs.writeFileSync(file, buf);
      return buf;
    },
  };
  return page;
}

/** Runs inside the page. Self-contained: it is sent to the browser as source text. */
function inPage(task, arg, extra) {
  const parseColor = (str) => {
    str = String(str).trim();
    let m = /^rgba?\(([^)]*)\)$/.exec(str);
    if (m) { const p = m[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; }
    m = /^color\(srgb\s+([^)]*)\)$/.exec(str);
    if (m) { const p = m[1].split(/[\s/]+/).filter(Boolean).map(parseFloat); return [p[0] * 255, p[1] * 255, p[2] * 255, p.length > 3 ? p[3] : 1]; }
    return null;
  };
  const over = (top, base) => { const a = top[3]; return [top[0] * a + base[0] * (1 - a), top[1] * a + base[1] * (1 - a), top[2] * a + base[2] * (1 - a), 1]; };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const hex = (c) => '#' + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  // The page ground. A theme with a solid ground paints --parchment. An ambient theme paints a
  // backdrop picture instead, so the caller passes a color sampled from it (extra.ground).
  const sampled = !!(extra && extra.ground);
  const ground = sampled ? extra.ground : (() => {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;width:0;height:0;background-color:var(--parchment)';
    document.body.appendChild(probe);
    const c = parseColor(getComputedStyle(probe).backgroundColor);
    probe.remove();
    return c ? over(c, [255, 255, 255, 1]) : [255, 255, 255, 1];
  })();
  const backdrop = (el) => { // what is painted behind el: every ancestor's background-color, composited
    const chain = [];
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) chain.push(n);
    let c = ground;
    for (let i = chain.length - 1; i >= 0; i--) {
      if (sampled && (chain[i] === document.documentElement || chain[i] === document.body)) continue; // under the backdrop
      const bg = parseColor(getComputedStyle(chain[i]).backgroundColor); if (bg && bg[3] > 0) c = over(bg, c);
    }
    return c;
  };
  const name = (el) => {
    let s = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + [...el.classList].map((c) => '.' + c).join('');
    const sec = el.closest('section');
    if (sec && sec !== el) s = (sec.id ? '#' + sec.id : '.' + sec.classList[0]) + ' ' + s;
    return s;
  };
  const inScope = (sel) => {
    const set = new Set();
    for (const r of document.querySelectorAll(sel)) { set.add(r); r.querySelectorAll('*').forEach((e) => set.add(e)); }
    return [...set];
  };
  const theme = document.documentElement.getAttribute('data-theme') || 'no data-theme';

  if (task === 'overflow') {
    const iw = window.innerWidth, sw = document.documentElement.scrollWidth;
    let who = '';
    if (sw > iw) {
      let worst = null;
      for (const el of document.body.querySelectorAll('*')) {
        const r = el.getBoundingClientRect();
        if (r.width && r.right > iw + 0.5 && (!worst || r.right > worst.right)) worst = { right: r.right, el };
      }
      if (worst) who = ', widest: ' + name(worst.el) + ' reaches ' + Math.round(worst.right) + 'px';
    }
    // Nothing on the home page may hang out of its own section, and no text may be cut off
    // by a box that hides what does not fit.
    const cut = [];
    for (const sec of document.querySelectorAll('main.nw > section')) {
      const s = sec.getBoundingClientRect();
      let hangs = false;
      for (const el of sec.querySelectorAll('*')) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || (el.checkVisibility && !el.checkVisibility())) continue; // not drawn, or inside a closed FAQ entry
        const out = Math.max(s.top - r.top, r.bottom - s.bottom);
        if (out > 1 && !hangs) { hangs = true; cut.push(name(el) + ' hangs ' + Math.round(out) + 'px out of its section'); }
        if (![...el.childNodes].some((x) => x.nodeType === 3 && x.nodeValue.trim())) continue;
        for (let p = el.parentElement; p && p !== sec; p = p.parentElement) {
          const cs = getComputedStyle(p);
          if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
          const b = p.getBoundingClientRect();
          if (r.left < b.left - 1 || r.right > b.right + 1 || r.top < b.top - 1 || r.bottom > b.bottom + 1) { cut.push(name(el) + ' is cut off by ' + name(p)); break; }
        }
      }
    }
    return { theme, iw, sw, who, cut };
  }

  if (task === 'fold') {
    const h = document.querySelector('.nw-hero');
    return h ? h.getBoundingClientRect().bottom + window.scrollY : null;
  }

  if (task === 'taps') {
    const want = new Set(document.querySelectorAll('.nw-pill, .nw-hero .btn, .store-btn, .theme-card, .faq-list summary'));
    const fails = [];
    let n = 0;
    for (const el of inScope(arg)) {
      if (!want.has(el)) continue;
      const h = el.getBoundingClientRect().height;
      if (!h) continue;
      n++;
      if (h < 43.99) fails.push(name(el) + ' "' + el.textContent.trim().replace(/\s+/g, ' ').slice(0, 24) + '" is ' + h.toFixed(1) + 'px tall');
    }
    return { fails, n };
  }

  if (task === 'contrast') {
    document.querySelectorAll('details').forEach((d) => { d.open = true; });
    const fails = [];
    let n = 0;
    for (const el of inScope(arg)) {
      const own = [...el.childNodes].filter((x) => x.nodeType === 3 && x.nodeValue.trim()).map((x) => x.nodeValue.trim()).join(' ');
      if (!own) continue;
      const cs = getComputedStyle(el), r = el.getBoundingClientRect();
      if (!r.width || !r.height || cs.visibility === 'hidden' || cs.display === 'none') continue;
      const raw = parseColor(cs.color);
      if (!raw) { fails.push(name(el) + ': cannot read the color ' + cs.color); continue; }
      let opacity = 1;
      for (let p = el; p && p.nodeType === 1; p = p.parentElement) opacity *= parseFloat(getComputedStyle(p).opacity);
      const bg = backdrop(el);
      const fg = over([raw[0], raw[1], raw[2], raw[3] * opacity], bg);
      const size = parseFloat(cs.fontSize), weight = parseInt(cs.fontWeight, 10) || 400;
      const need = size >= 24 || (size >= 18.66 && weight >= 700) || el.classList.contains('nw-stars') ? 3 : 4.5;
      const cr = ratio(fg, bg);
      n++;
      if (cr < need) fails.push(name(el) + ' "' + own.replace(/\s+/g, ' ').slice(0, 26) + '" ' + cr.toFixed(2) + ':1, needs ' + need + ' (' + hex(fg) + ' on ' + hex(bg) + ')');
    }
    return { theme, fails, n };
  }

  if (task === 'focus') {
    document.querySelectorAll('details').forEach((d) => { d.open = true; }); // links in a closed entry cannot take focus
    const fails = [];
    // Under "zoom" the browser reports an outline's width before scaling; this is the scale.
    const zoomOf = (node) => { let z = 1; for (let p = node; p && p.nodeType === 1; p = p.parentElement) z *= parseFloat(getComputedStyle(p).zoom) || 1; return z; };
    let n = 0;
    for (const el of inScope(arg)) { // every link, button and FAQ question, not a sample of them
      const tag = el.tagName.toLowerCase();
      if (tag !== 'a' && tag !== 'button' && tag !== 'summary') continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const surface = el.closest('.nw-card') ? 'card' : el.closest('.nw-band') ? 'band' : 'ground';
      n++;
      // Focus must also show on the theme card that is already picked, which wears a ring of its own.
      const picked = el.matches('.theme-card[aria-pressed="true"]') ? el.querySelector('.theme-screen') : null;
      const look = (node) => { const cs = getComputedStyle(node); return [cs.outlineStyle, cs.outlineWidth, cs.outlineOffset, cs.outlineColor, cs.boxShadow].join(' '); };
      const before = picked && look(picked);
      el.focus({ preventScroll: true });
      if (document.activeElement !== el) { fails.push(name(el) + ': cannot take focus'); continue; }
      if (!el.matches(':focus-visible')) { fails.push(name(el) + ': not :focus-visible after a Tab press'); continue; }
      if (picked && look(picked) === before) fails.push(name(el) + ': focus changes nothing on the theme card that is already picked');
      let best = null;
      for (const c of [el, ...el.querySelectorAll('*')]) { // theme cards draw the ring on .theme-screen
        const cs = getComputedStyle(c), w = parseFloat(cs.outlineWidth) * zoomOf(c); // as painted
        if (cs.outlineStyle === 'none' || !(w >= 1.95)) continue;
        const col = parseColor(cs.outlineColor);
        if (!col) continue;
        const bg = backdrop(c.parentElement || c), ring = over(col, bg), cr = ratio(ring, bg);
        if (!best || cr > best.cr) best = { cr, ring: hex(ring), bg: hex(bg) };
      }
      if (!best) fails.push(name(el) + ' (' + surface + '): no focus outline of 2px or more');
      else if (best.cr < 3) fails.push(name(el) + ' (' + surface + '): focus ring ' + best.ring + ' on ' + best.bg + ' is ' + best.cr.toFixed(2) + ':1, needs 3');
    }
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    return { theme, fails, n };
  }

  if (task === 'themes') {
    const fails = [];
    const cards = [...document.querySelectorAll('.theme-card[data-theme]')];
    const ids = cards.map((c) => c.dataset.theme);
    if (ids.slice().sort().join() !== arg.ids.slice().sort().join()) fails.push('theme cards are [' + ids.join(', ') + ']');
    for (const card of cards) {
      const id = card.dataset.theme;
      card.click();
      const got = document.documentElement.getAttribute('data-theme');
      if (got !== id) fails.push('click ' + id + ': html[data-theme] is ' + got);
      const pressed = cards.filter((c) => c.getAttribute('aria-pressed') === 'true');
      if (pressed.length !== 1 || pressed[0] !== card) fails.push('click ' + id + ': ' + pressed.length + ' cards have aria-pressed="true"');
      let stored = null;
      try { stored = localStorage.getItem(arg.key); } catch (e) { /* storage blocked */ }
      if (stored !== id) fails.push('click ' + id + ': localStorage holds ' + stored);
    }
    return { fails, n: cards.length };
  }

  if (task === 'summary') { // where to click to open the first FAQ entry
    const s = document.querySelector('#faq summary') || document.querySelector('summary');
    if (!s) return null;
    s.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = s.getBoundingClientRect();
    return { x: r.left + Math.min(40, r.width / 2), y: r.top + r.height / 2, open: s.parentElement.open };
  }
  if (task === 'summary-open') {
    const s = document.querySelector('#faq summary') || document.querySelector('summary');
    return !!(s && s.parentElement.open);
  }
  if (task === 'ambient-hide') { // an ambient theme: leave only its backdrop on screen, to be sampled
    if (getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() !== 'transparent') return false;
    const st = document.createElement('style');
    st.id = 'check-home-backdrop-only';
    st.textContent = 'body > :not(.ambient) { visibility: hidden !important; }';
    document.head.appendChild(st);
    return true;
  }
  if (task === 'ambient-show') { const st = document.getElementById('check-home-backdrop-only'); if (st) st.remove(); return true; }

  if (task === 'strip-color-mix') { // the page as a browser without color-mix() draws it
    let n = 0;
    const strip = (owner) => {
      let rules;
      try { rules = owner.cssRules; } catch (e) { return; }
      for (let i = rules.length - 1; i >= 0; i--) {
        const r = rules[i];
        if (r instanceof CSSSupportsRule && /color-mix/.test(r.conditionText)) { owner.deleteRule(i); n++; } else if (r.cssRules) strip(r);
      }
    };
    for (const sheet of document.styleSheets) strip(sheet);
    return n;
  }

  if (task === 'tab-mark') { // everything that could take focus, in page order
    const list = [...document.querySelectorAll('a[href], button, summary, input, select, textarea, [tabindex]')];
    window.__checkHomeTabList = list;
    return list.map((el) => {
      const r = el.getBoundingClientRect();
      const drawn = !!(r.width && r.height) && (!el.checkVisibility || el.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true }));
      return { name: name(el), main: !!el.closest('main'), shown: drawn && !el.disabled && el.tabIndex >= 0 };
    });
  }
  if (task === 'tab-now') { // where a Tab press left the focus
    const el = document.activeElement;
    if (!el || el === document.body || el === document.documentElement) return null;
    const r = el.getBoundingClientRect();
    const ringed = [el, ...el.querySelectorAll('*')].some((c) => { const cs = getComputedStyle(c); return cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 1.95; });
    return { i: (window.__checkHomeTabList || []).indexOf(el), name: name(el), visible: el.matches(':focus-visible'), ringed,
      inView: r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth };
  }

  if (task === 'big-text') { document.documentElement.style.fontSize = '125%'; return true; }
  return null;
}

const RENDER = [['R1', 'overflow'], ['R2', 'hero-fold'], ['R3', 'taps'], ['R4', 'theme-switch'], ['R5', 'contrast'], ['R6', 'focus'],
  ['R7', 'inner-pages'], ['R8', 'no-js'], ['R9', 'unknown-theme'], ['R10', 'big-text'], ['R11', 'no-color-mix'], ['R12', 'tab-order']];

/* The lightest and the darkest color of a backdrop screenshot, leaving out the outer 1% at each
   end: a few star or firefly pixels are not what a line of text sits on. */
function backdropExtremes(png) {
  const lin = new Float64Array(256);
  for (let v = 0; v < 256; v++) { const c = v / 255; lin[v] = c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  const n = png.w * png.h, lum = new Float64Array(n), order = new Uint32Array(n);
  for (let y = 0, i = 0; y < png.h; y++) {
    for (let x = 0, o = y * png.step + 1; x < png.w; x++, o += png.bpp, i++) {
      lum[i] = 0.2126 * lin[png.raw[o]] + 0.7152 * lin[png.raw[o + 1]] + 0.0722 * lin[png.raw[o + 2]];
      order[i] = i;
    }
  }
  order.sort((a, b) => lum[a] - lum[b]);
  const at = (q) => { const i = order[Math.min(n - 1, Math.floor(n * q))], o = Math.floor(i / png.w) * png.step + 1 + (i % png.w) * png.bpp; return [png.raw[o], png.raw[o + 1], png.raw[o + 2], 1]; };
  return [{ label: 'darkest backdrop', ground: at(0.01) }, { label: 'lightest backdrop', ground: at(0.99) }];
}

async function render(want, opts) {
  const fails = {}, notes = {};
  for (const [id] of RENDER) { fails[id] = []; notes[id] = ''; }
  const fail = (id, msg) => fails[id].push(msg);
  let browser = null, headDir = null;
  const servers = [];
  const cleanUp = async () => {
    for (const srv of servers.splice(0)) { try { srv.close(); if (srv.closeAllConnections) srv.closeAllConnections(); } catch (e) { /* ignore */ } }
    for (const b of [...LIVE]) await closeBrowser(b); // also one that was still starting
    if (headDir) { rmrf(headDir); headDir = null; }
  };
  let stopping = null; // Ctrl+C: leave no browser or temp folder behind, then end the process
  const onInterrupt = () => { stopping = cleanUp().finally(() => process.exit(130)); };
  process.once('SIGINT', onInterrupt);
  try {
    browser = await launchBrowser();
    const site = await serve(ROOT);
    servers.push(site.srv);
    const home = site.url + '/index.html';
    const page = await newPage(browser.cdp);
    const count = { text: 0, plain: 0, focus: 0, taps: 0, widths: 0, tabs: 0 };

    const overflow = async (id, label) => {
      const r = await page.eval(inPage, 'overflow');
      count.widths++;
      if (r.sw > r.iw) fail(id, label + ': the page is ' + r.sw + 'px wide in a ' + r.iw + 'px window' + r.who);
      r.cut.forEach((c) => fail(id, label + ': ' + c));
    };
    /** grounds: [{ label, ground }] from groundsOf(), so an ambient theme is measured on its real backdrop. */
    const contrast = async (id, label, grounds = [null], tally = 'text') => {
      for (const g of grounds) {
        const where = label + (g ? ' on the ' + g.label : '');
        const r = await page.eval(inPage, 'contrast', opts.scope, g);
        count[tally] += r.n;
        if (!r.n) fail(id, where + ': no text found in scope "' + opts.scope + '"');
        r.fails.forEach((f) => fail(id, where + ': ' + f));
      }
    };
    /** [null] for a theme with a solid ground; for an ambient theme, the two ends of its backdrop. */
    const groundsOf = async () => {
      if (!(await page.eval(inPage, 'ambient-hide'))) return [null];
      try {
        await page.settle();
        const png = decodePng(Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        if (!png) throw new Error('cannot read the screenshot of the backdrop');
        return backdropExtremes(png);
      } finally {
        await page.eval(inPage, 'ambient-show');
        await page.settle();
      }
    };
    const resize = async (w) => { await page.size(w); await page.settle(); };

    // One load per theme covers R1, R2, R3, R5, R6 and R11.
    if (['R1', 'R2', 'R3', 'R5', 'R6', 'R11'].some(want)) {
      for (const theme of THEMES) {
        const coral = theme === DEFAULT_THEME;
        if (!coral && !['R1', 'R5', 'R6', 'R11'].some(want)) continue;
        await page.load(home, { theme, width: 1280 });
        const grounds = ['R5', 'R6', 'R11'].some(want) ? await groundsOf() : [null];
        if (want('R1')) await overflow('R1', theme + ' 1280');
        if (coral && want('R2')) {
          const bottom = await page.eval(inPage, 'fold');
          if (bottom === null) fail('R2', 'no .nw-hero on the page');
          else { notes.R2 = 'hero ends at ' + Math.round(bottom) + 'px'; if (bottom > 800) fail('R2', 'the hero ends at ' + Math.round(bottom) + 'px, below an 800px-tall window'); }
        }
        if (want('R6')) {
          await page.key('Tab', 9); // puts the browser in keyboard mode, so focus() shows the ring
          for (const g of grounds) {
            const r = await page.eval(inPage, 'focus', opts.scope, g);
            count.focus += r.n;
            r.fails.forEach((f) => fail('R6', theme + (g ? ' on the ' + g.label : '') + ': ' + f));
          }
        }
        if (want('R5')) await contrast('R5', theme, grounds);
        if (want('R1') || (coral && want('R3'))) {
          await resize(375);
          if (want('R1')) await overflow('R1', theme + ' 375');
          if (coral && want('R3')) {
            const r = await page.eval(inPage, 'taps', opts.scope);
            count.taps = r.n;
            r.fails.forEach((f) => fail('R3', f));
          }
        }
        if (coral && want('R1')) for (const w of [320, 768]) { await resize(w); await overflow('R1', theme + ' ' + w); }
        if (want('R11')) { // last: it takes rules out of the loaded page
          if (!(await page.eval(inPage, 'strip-color-mix'))) fail('R11', theme + ': found no @supports (color-mix) rule to leave out');
          await contrast('R11', theme + ' without color-mix()', grounds, 'plain');
        }
      }
      notes.R1 = count.widths + ' window sizes';
      notes.R3 = count.taps + ' tap targets at 375px';
      notes.R5 = count.text + ' text elements over ' + THEMES.length + ' themes';
      notes.R6 = count.focus + ' focus rings over ' + THEMES.length + ' themes';
      notes.R11 = count.plain + ' text elements over ' + THEMES.length + ' themes';
    }

    if (want('R4')) {
      await page.load(home, { width: 1280 });
      const r = await page.eval(inPage, 'themes', { ids: THEMES, key: THEME_KEY });
      r.fails.forEach((f) => fail('R4', f));
      notes.R4 = r.n + ' theme cards';
    }

    if (want('R7')) {
      if (!BASELINE) headDir = exportHead();
      const old = await serve(BASELINE || headDir);
      servers.push(old.srv);
      if (fs.existsSync(opts.shots)) { // comparison images from an earlier run would read as current failures
        for (const f of fs.readdirSync(opts.shots)) if (/^changed-.*\.png$/.test(f)) fs.rmSync(path.join(opts.shots, f));
      }
      for (const p of INNER_PAGES) {
        if (!fs.existsSync(path.join(BASELINE || headDir, p))) { fail('R7', p + ' is not in HEAD'); continue; }
        await page.load(old.url + '/' + p, { width: 1280 });
        const before = await page.shot(null);
        await page.load(site.url + '/' + p, { width: 1280 });
        const after = await page.shot(null);
        const changed = renderChanged(before, after);
        if (changed) {
          fs.mkdirSync(opts.shots, { recursive: true });
          const stem = path.join(opts.shots, 'changed-' + p.replace(/[\\/]/g, '_').replace(/\.html$/, ''));
          fs.writeFileSync(stem + '-head.png', before);
          fs.writeFileSync(stem + '-now.png', after);
          fail('R7', p + ' renders differently from HEAD: ' + changed + ' (see ' + stem + '-head.png and -now.png)');
        }
      }
      notes.R7 = INNER_PAGES.length + ' other pages look the same as the last commit';
    }

    if (want('R8')) {
      await page.load(home, { theme: null, width: 375, js: false });
      const attrNow = await page.eval(() => document.documentElement.getAttribute('data-theme'));
      if (attrNow !== null) fail('R8', 'scripts ran: html[data-theme] is ' + attrNow);
      await overflow('R8', 'scripts off 375');
      await resize(1280);
      await overflow('R8', 'scripts off 1280');
      const at = await page.eval(inPage, 'summary');
      if (!at) fail('R8', 'no <summary> on the page');
      else {
        await page.click(at.x, at.y);
        await sleep(150);
        if ((await page.eval(inPage, 'summary-open')) === at.open) fail('R8', 'clicking the first FAQ question does not open it with scripts off');
      }
      await contrast('R8', 'scripts off');
      await page.send('Emulation.setScriptExecutionDisabled', { value: false });
    }

    if (want('R9')) {
      await page.load(home, { theme: 'no_such_theme', width: 1280 });
      const attrNow = await page.eval(() => document.documentElement.getAttribute('data-theme'));
      if (attrNow !== 'no_such_theme') fail('R9', 'expected html[data-theme="no_such_theme"], got ' + attrNow);
      await overflow('R9', 'unknown theme 1280');
      await contrast('R9', 'unknown theme');
    }

    if (want('R10')) {
      // Both sides of each breakpoint. 1041-1199px is left out: there the shared header's nav
      // (not this page's to change) is wider than the window at 125% text, on every page.
      const widths = [320, 375, 560, 561, 768, 860, 861, 980, 981, 1280];
      await page.load(home, { width: widths[0] });
      await page.eval(inPage, 'big-text');
      for (const w of widths) { await resize(w); await overflow('R10', 'text 125% at ' + w); }
      notes.R10 = widths.length + ' widths';
    }

    if (want('R12')) {
      // Press Tab through the whole page, as a keyboard user does: focus must move down the page in
      // order, show a ring on screen at every stop, and miss no link or button of the home page.
      // Reduced motion turns the page's smooth scrolling off, so each stop can be measured at once.
      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      for (const width of [1280, 375]) {
        await page.load(home, { width });
        const list = await page.eval(inPage, 'tab-mark');
        const seen = [], at = 'Tab at ' + width + 'px: ';
        for (let k = 0; k < list.length + 2; k++) {
          await page.key('Tab', 9);
          await page.settle(); // two frames: under reduced motion a style change still lands a frame later
          const now = await page.eval(inPage, 'tab-now');
          if (!now) break; // focus left the page: the end
          if (now.i < 0) { fail('R12', at + 'focus went to ' + now.name + ', which is no link, button or question'); break; }
          if (seen.includes(now.i)) { if (now.i !== seen[0]) fail('R12', at + 'focus came back to ' + now.name + ' after ' + list[seen[seen.length - 1]].name); break; }
          if (seen.length && now.i < seen[seen.length - 1]) fail('R12', at + now.name + ' takes focus after ' + list[seen[seen.length - 1]].name + ', which comes later on the page');
          if (!now.visible || !now.ringed) fail('R12', at + now.name + ' shows no focus ring');
          if (!now.inView) fail('R12', at + now.name + ' takes focus off screen');
          seen.push(now.i);
        }
        if (!seen.length) fail('R12', at + 'the first Tab press focused nothing');
        list.forEach((e, i) => { if (e.main && e.shown && !seen.includes(i)) fail('R12', at + 'never reaches ' + e.name); });
        count.tabs += seen.length;
      }
      await page.send('Emulation.setEmulatedMedia', { features: [] });
      notes.R12 = count.tabs + ' stops at 2 widths';
    }

    // Screenshots, always.
    fs.mkdirSync(opts.shots, { recursive: true });
    for (const theme of THEMES) {
      await page.load(home, { theme, width: 1280 });
      await page.shot(path.join(opts.shots, 'home-' + theme + '-1280.png'), true);
    }
    for (const w of [375, 768]) {
      await page.load(home, { width: w });
      await page.shot(path.join(opts.shots, 'home-' + DEFAULT_THEME + '-' + w + '.png'), true);
    }
  } catch (e) {
    for (const [id] of RENDER) if (want(id)) fail(id, 'could not finish: ' + e.message);
  } finally {
    process.removeListener('SIGINT', onInterrupt);
    if (stopping) await stopping; // the process ends inside it
    await cleanUp();
  }
  return { fails, notes };
}

// ---------------------------------------------------------------- run

function parseArgs(argv) {
  const o = { render: false, only: null, scope: 'main', shots: path.join(os.tmpdir(), 'budgetark-home-shots'), dead: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--render') o.render = true;
    else if (a === '--dead-classes') o.dead = true;
    else if (a === '--only') o.only = new Set(String(argv[++i] || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean));
    else if (a === '--scope') o.scope = String(argv[++i] || 'main');
    else if (a === '--shots') o.shots = path.resolve(String(argv[++i] || '.'));
    else if (a === '--baseline') o.baseline = path.resolve(String(argv[++i] || '.'));
    else { console.error('unknown option: ' + a + '\nusage: node scripts/check-home.js [--render] [--only ID,ID] [--scope "<selectors>"] [--shots <dir>] [--baseline <dir>] [--dead-classes]'); process.exit(2); }
  }
  return o;
}

function report(id, name, fails, note) {
  if (!fails.length) { console.log('PASS ' + id + ' ' + name + (note ? ' (' + note + ')' : '')); return true; }
  const shown = fails.slice(0, 10).map((s) => (s.length > 320 ? s.slice(0, 317) + '...' : s));
  console.log('FAIL ' + id + ' ' + name + ': ' + shown.join('; ') + (fails.length > shown.length ? '; (+' + (fails.length - shown.length) + ' more)' : ''));
  return false;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.baseline) {
    if (!fs.existsSync(path.join(opts.baseline, 'index.html'))) { console.error('--baseline: no index.html in ' + opts.baseline); return 2; }
    BASELINE = opts.baseline;
  }
  if (opts.dead) { for (const c of deadClasses()) console.log(c); return 0; }
  const known = new Set([...CHECKS.map((c) => c.id), ...RENDER.map((r) => r[0])]);
  if (opts.only) for (const id of opts.only) if (!known.has(id)) { console.error('unknown check: ' + id); return 2; }
  const want = (id) => (opts.only ? opts.only.has(id) : id[0] === 'S' ? !OPT_IN.has(id) : opts.render);
  if (!opts.render && opts.only && [...opts.only].some((id) => id[0] === 'R')) { console.error('R checks need --render'); return 2; }

  let failed = 0;
  const all = [];
  const ctx = {
    get W() { return work('index.html'); }, get H() { return head('index.html'); },
    get WM() { return once('wm', () => mainOf(work('index.html'))); }, get HM() { return once('hm', () => mainOf(head('index.html'))); },
    get WCSS() { return work('css/style.css'); }, get HCSS() { return head('css/style.css'); },
  };
  // Once the last commit holds the Night Watch page, it is the reference for what is pinned.
  const committed = () => once('committed', () => /<main\b[^>]*\sclass="(?:[^"]*\s)?nw[\s"]/.test(ctx.H));
  const lastCommit = { get W() { return ctx.H; }, get H() { return ctx.H; }, get WM() { return ctx.HM; }, get HM() { return ctx.HM; }, get WCSS() { return ctx.HCSS; }, get HCSS() { return ctx.HCSS; } };
  for (const c of CHECKS) {
    if (!want(c.id)) continue;
    const fails = [];
    let note = '', last = null;
    if (PINNED.has(c.id) && committed()) { // read what the last commit says, by running the check on it
      last = new Map();
      try { c.fn({ fail() {}, note() {}, pin: (label, got) => { last.set(label, got); } }, lastCommit); } catch (e) { /* the check will say so below */ }
    }
    const pin = (label, got, planned, same) => {
      const known = last !== null && last.has(label);
      if (!known && planned === undefined) return; // an added item: its count is what fails until committed
      const ref = known ? last.get(label) : planned;
      const ok = !known && same ? same(got, planned) : String(got) === String(ref);
      if (!ok) fails.push(label + ' is "' + got + '", ' + (known ? 'the last commit has "' + ref + '"' : 'want "' + (Array.isArray(ref) ? ref.join('", "') : ref) + '"'));
    };
    try { c.fn({ fail: (m) => { fails.push(m); }, note: (m) => { note = m; }, pin }, ctx); } catch (e) { fails.push('the check itself crashed: ' + (e.stack || e.message).split('\n').slice(0, 2).join(' ')); }
    all.push(...fails.map((f) => c.id + ' ' + f));
    if (!report(c.id, c.name, fails, note)) failed++;
  }
  if (opts.render && RENDER.some(([id]) => want(id))) {
    const r = await render(want, opts);
    for (const [id, name] of RENDER) {
      if (!want(id)) continue;
      all.push(...r.fails[id].map((f) => id + ' ' + f));
      if (!report(id, name, r.fails[id], r.notes[id])) failed++;
    }
    const list = path.join(opts.shots, 'failures.txt');
    if (fs.existsSync(opts.shots)) { if (all.length) fs.writeFileSync(list, all.join('\n') + '\n'); else if (fs.existsSync(list)) fs.rmSync(list); }
    console.log('screenshots: ' + opts.shots + (all.length ? ' (every failure is listed in failures.txt there)' : ''));
  }
  return failed ? 1 : 0;
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }, (e) => { console.error(e); process.exitCode = 1; });
} else {
  module.exports = { ROOT, THEMES, serve, launchBrowser, closeBrowser, newPage, inPage, render, renderChanged, parseCss, expandIs, classTokens, sharedClasses, els, text };
}
