#!/usr/bin/env node
import { pathToFileURL } from 'node:url';

const defaultOrigin = 'https://mobile.onesa.eu';

function validatedOrigin(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Provide an HTTPS Onesa Mobile origin.'); }
  if (url.protocol !== 'https:' || url.port || !url.hostname.endsWith('.onesa.eu') ||
      ![url.origin, url.origin + '/'].includes(value)) {
    throw new Error('Provide only an HTTPS .onesa.eu origin, with no port, path, credentials or query.');
  }
  return url.origin;
}

export async function inspectMobileGateway(value, request = fetch) {
  const origin = validatedOrigin(value);
  const checks = [
    ['/api/healthz', 200, (x) => x?.status === 'ok' && x.mode === 'production' &&
      x.serviceStatus === 'prelaunch' && x.networkConnected === false],
    ['/api/v1/status', 200, (x) => x?.mode === 'production' && x.serviceStatus === 'prelaunch' &&
      x.productionReady === false && x.networkConnected === false && x.commercialSalesEnabled === false &&
      x.capabilities?.launchInterest === true && x.capabilities.subscriberPilot === false &&
      x.capabilities.labBilling === false && x.capabilities.carrierProvisioning === false &&
      x.capabilities.satelliteEntitlement === false && x.capabilities.livePayments === false],
    ['/api/v1/session', 200, (x) => x?.mode === 'production' && x.authMode === 'onesa' &&
      x.ssoAvailable === true && x.authenticated === false && x.user === null && x.csrfToken === null],
    ['/api/v1/ops/snapshot', 401, () => true],
  ];
  return Promise.all(checks.map(async ([path, expected, matches]) => {
    try {
      const response = await request(origin + path, {
        method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(8_000),
        headers: { accept: 'application/json' },
      });
      const json = response.headers.get('content-type')?.split(';')[0].trim() === 'application/json';
      // Never retain an unexpected success body from the protected snapshot endpoint.
      if (path === '/api/v1/ops/snapshot' && response.status !== 401 && response.status !== 503) {
        await response.body?.cancel();
        return { path, pass: false, status: response.status, reason: 'protected endpoint did not reject anonymous access' };
      }
      const payload = json ? await response.json() : null;
      if (!json) await response.body?.cancel();
      if (response.status === 503 && payload?.error?.code === 'BACKEND_NOT_CONNECTED') {
        return { path, pass: false, status: 503, reason: 'BACKEND_NOT_CONNECTED' };
      }
      const missingGate = response.status !== expected || !json ||
        response.headers.has('set-cookie') || !matches(payload);
      return { path, pass: !missingGate, status: response.status,
        reason: missingGate ? 'unexpected status, contract or anonymous cookie' : 'expected response' };
    } catch {
      return { path, pass: false, reason: 'request or JSON check failed' };
    }
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length > 3) {
    console.error('Usage: node scripts/check-hosted-gateway.mjs [https://approved-gateway.onesa.eu]');
    process.exitCode = 2;
  } else {
    try {
      const checks = await inspectMobileGateway(process.argv[2] ?? defaultOrigin);
      for (const { path, pass, status, reason } of checks) {
        console.log([pass ? 'PASS' : 'FAIL', path, status ?? 'no status', reason].join(' '));
      }
      if (!checks.every(({ pass }) => pass)) process.exitCode = 1;
    } catch (error) {
      console.error(error.message);
      process.exitCode = 2;
    }
  }
}
