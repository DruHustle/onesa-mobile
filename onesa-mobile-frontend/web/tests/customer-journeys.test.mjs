import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const app = read('../src/App.tsx');
const workspace = read('../src/workspace/WorkspaceApp.tsx');
const customer = read('../src/workspace/Customer.tsx');
const notFound = read('../public/404.html');

test('an unknown address gets a branded, script-free page with ways back instead of a plain-text error', () => {
  assert.match(notFound, /<title>Page not found · Onesa Mobile<\/title>/);
  assert.match(notFound, /name="robots" content="noindex"/);
  assert.doesNotMatch(notFound, /<script/i, 'the strict CSP allows no inline script');
  for (const href of ['href="/"', 'href="/#demo"', 'href="/account/"']) assert.ok(notFound.includes(href), href);
  assert.doesNotMatch(notFound, /https?:\/\/(?!onesa)/, 'no third-party resources');
});

test('the public site links the Onesa privacy notice, legal notice, contact and accessibility pages', () => {
  for (const path of ['contact', 'privacy', 'impressum', 'accessibility']) assert.ok(app.includes(`https://onesa.eu/en/${path}`), path);
  assert.match(app, /id="questions"/);
  assert.match(app, /When will Onesa Mobile launch\?/);
});

test('accounts that are not connected yet show a calm next step, not a retry-only error', () => {
  assert.match(workspace, /isNotConnected\(error\)/);
  assert.match(workspace, /function NotOpenYet\(/);
  assert.match(workspace, /href="\/#demo">Explore the app preview/);
  assert.match(workspace, /'Check again'/);
});

test('signed-in Onesa customers can reach their Onesa account and see a readable sign-in label', () => {
  assert.doesNotMatch(customer, /'account settings'/);
  assert.match(customer, /'Onesa account'/);
  assert.match(customer, /Manage your Onesa account/);
  assert.match(customer, /onesaAccountClosureUrl/);
});

test('registering launch interest is the primary action until the customer has registered', () => {
  assert.match(customer, /<MutationButton primary=\{!registered\}/);
  assert.match(customer, /doesn’t reserve a plan, number or SIM/);
});
