import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const rule = (css, selector) => {
  const start = css.indexOf(`${selector} {`);
  assert.ok(start >= 0, `missing ${selector}`);
  return css.slice(start, css.indexOf("}", start));
};
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test("the shared lockup puts a lowercase product name inline at 40–45% of the wordmark", async () => {
  const css = await read("../public/brand/onesa-lockup.css");
  assert.match(rule(css, ".onesa-lockup"), /white-space: nowrap/);
  assert.match(rule(css, ".onesa-lockup-text"), /align-items: baseline/);
  assert.match(rule(css, ".onesa-lockup-word"), /font-weight: 800/);
  assert.match(rule(css, ".onesa-lockup-word"), /letter-spacing: -0\.03em/);
  const ratio = Number(rule(css, ".onesa-lockup-product").match(/font-size: ([\d.]+)em/)[1]);
  assert.ok(ratio >= 0.4 && ratio <= 0.45, String(ratio));
  assert.doesNotMatch(rule(css, ".onesa-lockup-product"), /text-transform|display: block/);
  // The product tint passes AA on navy; the light tone passes on the page background.
  assert.ok(contrast("#dbebdf", "#001a33") >= 4.5);
  assert.ok(contrast("#006f53", "#f8f9f5") >= 4.5);
  assert.match(rule(css, '.onesa-lockup[data-tone="light"]'), /--lockup-product: #006f53/);
});

test("every web surface uses the one lockup, named once as Onesa Mobile", async () => {
  const component = await read("../src/brand/OnesaLockup.tsx");
  assert.match(component, /role="img" aria-label="Onesa Mobile"/);
  for (const html of [await read("../index.html"), await read("../public/404.html")])
    assert.match(html, /brand\/onesa-lockup\.css/);
  const notFound = await read("../public/404.html");
  assert.match(notFound, /class="onesa-lockup" data-tone="dark" role="img" aria-label="Onesa Mobile"/);
  for (const path of ["../src/App.tsx", "../src/workspace/components.tsx", "../src/internal/InternalApp.tsx"]) {
    const source = await read(path);
    assert.match(source, /<OnesaLockup/, path);
    assert.doesNotMatch(source, /brand-mobile|onesa ?<small>|ops-brand-mark|mw-mark/, path);
  }
});
