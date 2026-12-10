import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDay,
  formatWhen,
  categoryName, customerQuestions, customerStatus, isNotConnected, launchInterestStatus, noteAuthor,
  notOpenCopy, requestName, requestTypes, supportCategories,
} from './customer-experience.ts';

test('only the not-connected deployment response becomes the planned not-open state', () => {
  assert.equal(isNotConnected({status: 503, code: 'BACKEND_NOT_CONNECTED', message: 'x'}), true);
  assert.equal(isNotConnected({status: 503, code: 'UPSTREAM_UNAVAILABLE'}), false);
  assert.equal(isNotConnected({status: 500, code: 'BACKEND_NOT_CONNECTED'}), false);
  assert.equal(isNotConnected(new Error('network')), false);
  assert.equal(isNotConnected(null), false);
  assert.match(notOpenCopy.title, /open soon/);
  assert.doesNotMatch(notOpenCopy.body + notOpenCopy.next, /error|failed/i);
});

test('help and request choices use API enum values with customer labels', () => {
  // The documented API enums (support category and account request type).
  const categories = ['registration', 'sim', 'coverage', 'billing', 'other'];
  const requests = ['account_closure', 'data_correction', 'sim_replacement', 'number_porting'];
  for (const [value] of supportCategories(true)) assert.ok(categories.includes(value), value);
  for (const [value] of requestTypes(true)) assert.ok(requests.includes(value), value);
  assert.deepEqual(supportCategories(false).map(([value]) => value), ['registration', 'coverage', 'other']);
  assert.deepEqual(requestTypes(false).map(([value]) => value), ['data_correction', 'account_closure']);
  assert.ok(supportCategories(true).some(([value]) => value === 'sim'));
  for (const [, label] of [...supportCategories(true), ...requestTypes(true)]) assert.doesNotMatch(label, /_/);
});

test('statuses, categories, requests and note authors read as plain language', () => {
  assert.equal(customerStatus('open'), 'Waiting for the team');
  assert.equal(customerStatus('in_progress'), 'In progress');
  assert.equal(customerStatus('awaiting_host'), 'Awaiting host');
  assert.equal(customerStatus(undefined), 'Not recorded');
  assert.equal(categoryName('registration'), 'Account');
  assert.equal(categoryName('unknown'), 'Other');
  assert.equal(requestName('account_closure'), 'Close my Onesa Mobile account');
  assert.equal(noteAuthor('customer'), 'You');
  assert.equal(noteAuthor('support'), 'Onesa team');
});

test('launch interest status is explicit for each stored state', () => {
  assert.deepEqual(launchInterestStatus(null), {label: 'Not registered yet', registered: false, since: null});
  assert.deepEqual(launchInterestStatus({state: 'registered', updatedAt: '2026-12-01T10:00:00.000Z'}), {label: 'You’re registered', registered: true, since: '2026-12-01T10:00:00.000Z'});
  assert.equal(launchInterestStatus({state: 'withdrawn', updatedAt: 'not a date'}).since, null);
});

test('common questions never promise a price, a date, a live network or emergency service', () => {
  assert.ok(customerQuestions.length >= 5);
  for (const {question, answer} of customerQuestions) {
    assert.ok(question.endsWith('?'));
    assert.doesNotMatch(answer, /\$|USD|ZWL|per month|launch(es|ing)? (in|on) \d|is live|guarantee/i);
  }
  assert.match(customerQuestions.find(item => /emergenc/i.test(item.question))!.answer, /not an emergency service/);
});

test('customer dates are short, never show seconds and hide invalid values', () => {
  const when = formatWhen('2026-12-10T14:12:45.000Z');
  assert.ok(when.length > 0);
  assert.doesNotMatch(when, /:45/);
  assert.equal(formatWhen('not a date'), '');
  assert.equal(formatDay('not a date'), '');
  assert.doesNotMatch(formatDay('2026-12-10T14:12:45.000Z'), /14|12:45/);
});
