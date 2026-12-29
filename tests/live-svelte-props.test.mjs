/**
 * Component previews hydrate their text props by zipping the source's
 * expressions with the live element's text. Runs the production functions from
 * live-browser.js against a real DOM (issue #2372).
 *
 * Needs Playwright Chromium (npx playwright install chromium); no engine
 * binary or dev server. Run with: node --test tests/live-svelte-props.test.mjs
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const SOURCE = readFileSync(new URL('../skill/scripts/live-browser.js', import.meta.url), 'utf8');

function between(from, to) {
  const start = SOURCE.indexOf(from);
  const end = SOURCE.indexOf(to, start);
  assert.ok(start !== -1 && end > start, `missing production source: ${from}`);
  return SOURCE.slice(start, end);
}

const PRODUCTION = [
  between('function parseOriginalMarkupElement(', 'function normalizeElementClassName('),
  between('function buildSveltePropValuesFromLiveElement(', 'async function mountSvelteComponentVariant('),
  between('function buildSvelteExpressionTextMap(', 'async function selectVariant('),
].join('\n');

let browser;
let page;

before(async () => {
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage();
});

after(async () => {
  await browser?.close();
});

/** Hydrate `exprs` as text props; also reports whether the live element changed. */
async function hydrate(originalMarkup, live, exprs, extra = []) {
  await page.setContent(live);
  return page.evaluate(({ production, originalMarkup, exprs, extra }) => {
    const liveEl = document.body.firstElementChild;
    const before = liveEl.outerHTML;
    const build = new Function(`${production}; return buildSveltePropValuesFromLiveElement;`)();
    const values = build(liveEl, {
      contractVersion: 2,
      originalMarkup,
      propContract: [...exprs.map((expr) => ({ prop: expr, expr, kind: 'text' })), ...extra],
    });
    return { values, untouched: liveEl.outerHTML === before };
  }, { production: PRODUCTION, originalMarkup, exprs, extra });
}

const cases = [
  {
    name: 'a rendered {#if} before the expression',
    source: '<div>{#if show}<p class="hi">Welcome</p>{/if}<h1>{title}</h1></div>',
    live: '<div><p class="hi svelte-1x">Welcome</p><h1>Dashboard</h1></div>',
    values: { title: 'Dashboard' },
  },
  {
    name: 'an {#if} that did not render',
    source: '<div>{#if show}<p class="hi">Welcome</p>{/if}<h1>{title}</h1></div>',
    live: '<div><h1>Dashboard</h1></div>',
    values: { title: 'Dashboard' },
  },
  {
    name: 'an {:else} branch',
    source: '<div>{#if user}<p>{user}</p>{:else}<a href="/in">Sign in</a>{/if}<h1>{title}</h1></div>',
    live: '<div><a href="/in">Sign in</a><h1>Dashboard</h1></div>',
    values: { title: 'Dashboard' },
  },
  {
    name: 'branches of the same shape',
    source: '<div>{#if a}<p>{a}</p>{:else if b}<p>{b}</p>{:else}<p>None</p>{/if}<h1>{title}</h1></div>',
    live: '<div><p>Second</p><h1>Dashboard</h1></div>',
    values: { title: 'Dashboard' },
  },
  {
    name: 'a branch with several roots and bare text',
    source: '<div>{#if show}Note: <b>One</b><i>Two</i>{/if}<h1>{title}</h1></div>',
    live: '<div>Note: <b>One</b><i>Two</i><h1>Dashboard</h1></div>',
    values: { title: 'Dashboard' },
  },
  {
    name: 'nested blocks below the picked element',
    source: '<section><header>{#if a}<em>New</em>{#if b}<u>Hot</u>{/if}{/if}<h1>{title}</h1></header><p>{body}</p></section>',
    live: '<section><header><em>New</em><u>Hot</u><h1>Dashboard</h1></header><p>Copy</p></section>',
    values: { title: 'Dashboard', body: 'Copy' },
  },
  {
    name: 'a condition holding a comparison and an object literal',
    source: '<div>{#if n > 1 && has({ n })}<p>Many</p>{/if}<h1>{title}</h1></div>',
    live: '<div><p>Many</p><h1>Dashboard</h1></div>',
    values: { title: 'Dashboard' },
  },
  {
    name: 'an element outside the block that looks like the branch',
    source: '<div>{#if show}<p>Welcome</p>{/if}<p>{title}</p></div>',
    live: '<div><p>Dashboard</p></div>',
    values: { title: 'Dashboard' },
  },
];

describe('Svelte preview text props beside {#if} blocks', () => {
  for (const { name, source, live, values } of cases) {
    it(`hydrates past ${name}`, async () => {
      const result = await hydrate(source, live, Object.keys(values));
      assert.deepEqual(result.values, values);
      assert.equal(result.untouched, true, 'the live element is the person\'s page');
    });
  }

  it('hydrates past an {#if} that wraps an {#each}', async () => {
    const result = await hydrate(
      '<div>{#if items.length}<h2>Items</h2><ul>{#each items as item}<li class="it">{item.name}</li>{/each}</ul>{/if}<h1>{title}</h1></div>',
      '<div><h2>Items</h2><ul><li class="it">A</li><li class="it">B</li></ul><h1>Dashboard</h1></div>',
      ['title'],
      [{ prop: 'items', expr: 'items', kind: 'collection', item: { rootTag: 'li', rootClasses: ['it'], textSlots: [{ key: 'name' }] } }],
    );
    assert.equal(result.values.title, 'Dashboard');
    assert.deepEqual(result.values.items, [{ name: 'A' }, { name: 'B' }]);
    assert.equal(result.untouched, true);
  });
});
