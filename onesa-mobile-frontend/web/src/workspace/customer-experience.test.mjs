import test from 'node:test';
import assert from 'node:assert/strict';
import { categoryName, customerQuestions, customerStatus, isNotConnected, notOpenCopy, overviewFacts, requestName, supportCategories } from './customer-experience.mjs';

test('only the holding response counts as "not open yet"; real outages keep their retry path', () => {
  assert.equal(isNotConnected({ status: 503, code: 'BACKEND_NOT_CONNECTED' }), true);
  assert.equal(isNotConnected({ status: 503, code: 'UPSTREAM_UNAVAILABLE' }), false);
  assert.equal(isNotConnected({ status: 502, code: 'BACKEND_NOT_CONNECTED' }), false);
  assert.equal(isNotConnected(null), false);
  assert.match(notOpenCopy('customer').title, /open soon/);
  assert.doesNotMatch(notOpenCopy('customer').body, /staff/i, 'customers are not told about staff services');
  assert.match(notOpenCopy('staff').title, /Staff operations/);
});

test('production customers see their launch interest instead of lab-only plan and usage facts', () => {
  const production = overviewFacts({ mode: 'production', launchInterestState: undefined, planName: 'Not selected', openCases: 0 });
  assert.deepEqual(production.map(f => f.label), ['Launch interest', 'Mobile service', 'Open support cases']);
  assert.equal(production[0].value, 'Not registered');
  assert.equal(overviewFacts({ mode: 'production', launchInterestState: 'registered', openCases: 2 })[0].value, 'Registered');
  assert.equal(overviewFacts({ mode: 'production', launchInterestState: 'withdrawn', openCases: 0 })[0].value, 'Withdrawn');
  assert.equal(production[1].value, 'Not available yet');
  const lab = overviewFacts({ mode: 'lab', planName: 'Reach', openCases: 1, casesClipped: true });
  assert.deepEqual(lab.map(f => f.label), ['Mobile service', 'Plan concept', 'Usage', 'Open cases shown']);
  assert.equal(lab[1].value, 'Reach');
});

test('support categories use the API enum and hide lab-only SIM and billing topics in production', () => {
  const allowed = ['registration', 'sim', 'coverage', 'billing', 'other'];
  for (const mode of ['production', 'lab']) for (const c of supportCategories(mode)) assert.ok(allowed.includes(c.value));
  assert.deepEqual(supportCategories('production').map(c => c.value), ['registration', 'coverage', 'other']);
  assert.ok(supportCategories('lab').some(c => c.value === 'sim'));
  assert.equal(categoryName('sim'), 'SIM');
  assert.equal(categoryName('unknown'), 'Other');
});

test('request and status names read as plain language', () => {
  assert.equal(requestName('account_closure'), 'Close my Onesa Mobile account');
  assert.equal(requestName('data_correction'), 'Correct my information');
  assert.equal(customerStatus('open'), 'Waiting for the team');
  assert.equal(customerStatus('in_progress'), 'In progress');
  assert.equal(customerStatus('something_new'), 'Something new');
  assert.equal(customerStatus(undefined), 'Not recorded');
});

test('help answers never promise a launch date, a price, a live network or emergency service', () => {
  assert.ok(customerQuestions.length >= 5);
  for (const { question, answer } of customerQuestions) {
    assert.ok(question.endsWith('?'));
    assert.doesNotMatch(answer, /\$|USD|\bprice is\b|launches on|is live|now available|guarantee/i);
  }
  assert.match(customerQuestions.find(q => /emergenc/i.test(q.question)).answer, /not an emergency service/);
});
