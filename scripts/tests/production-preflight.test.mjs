import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { listeningPorts, productionBinding, publishedTcpPorts, verifyVacantBinding } from '../preflight-production-runtime.mjs';

const emptyInventory = { hostPorts: [], publishedPorts: [], dockerSubnets: [] };

test('first install refuses the occupied default loopback port and accepts an available approved override', () => {
  const header = 'sl  local_address rem_address   st\n';
  const ipv4 = `${header} 0: 0100007F:1F91 00000000:0000 0A\n 1: 0100007F:1F92 0100007F:9A04 01\n`;
  const ipv6 = `${header} 0: 00000000000000000000000000000000:1F93 00000000000000000000000000000000:0000 0A\n`;
  const hostPorts = listeningPorts([ipv4, ipv6]);
  assert.deepEqual(hostPorts, [8081, 8083]);
  assert.throws(() => verifyVacantBinding(productionBinding({}), { ...emptyInventory, hostPorts }), /TCP port 8081 is occupied/);
  const approved = productionBinding({ MOBILE_PRODUCTION_PORT: '8084', MOBILE_LAB_PORT: '8081' });
  assert.doesNotThrow(() => verifyVacantBinding(approved, { ...emptyInventory, hostPorts }));
  const publishedPorts = publishedTcpPorts([{ '8080/tcp': [{ HostPort: '8084' }], '53/udp': [{ HostPort: '8053' }], '8443/tcp': null }]);
  assert.deepEqual(publishedPorts, [8084]);
  assert.throws(() => verifyVacantBinding(approved, { ...emptyInventory, publishedPorts }), /TCP port 8084 is occupied/);
});

test('preflight recognizes an actual Linux loopback listener', { skip: process.platform !== 'linux' }, async t => {
  const server = createServer();
  t.after(() => server.close());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const binding = productionBinding({ MOBILE_PRODUCTION_PORT: String(server.address().port) });
  const hostPorts = listeningPorts([readFileSync('/proc/net/tcp', 'utf8')]);
  assert.throws(() => verifyVacantBinding(binding, { ...emptyInventory, hostPorts }), /is occupied/);
});

const docker = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], { encoding: 'utf8', timeout: 5000 });
test('operator command stops on the occupied listener before requiring Mobile identity files', {
  skip: process.platform !== 'linux' || docker.status !== 0,
}, async t => {
  const server = createServer();
  t.after(() => server.close());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const env = { ...process.env, MOBILE_PRODUCTION_PORT: String(server.address().port), COMPOSE_PROJECT_NAME: 'onesa-mobile-production' };
  const script = fileURLToPath(new URL('../preflight-production-runtime.mjs', import.meta.url));
  const run = spawnSync(process.execPath, [script], { env, encoding: 'utf8', timeout: 15000 });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /TCP port \d+ is occupied/);
  assert.equal(run.stdout, '');
});

test('production subnet must leave room for distinct private addresses and cannot overlap occupied Docker networks', () => {
  const defaults = productionBinding({});
  assert.throws(() => verifyVacantBinding(defaults, { ...emptyInventory, dockerSubnets: ['172.31.248.0/23'] }), /overlaps/);
  assert.doesNotThrow(() => verifyVacantBinding(defaults, { ...emptyInventory, dockerSubnets: ['172.31.248.0/28', 'fd01::/64'] }));
  assert.throws(() => productionBinding({ MOBILE_PRODUCTION_PORT: '65536' }), /valid MOBILE_PRODUCTION_PORT/);
  assert.throws(() => productionBinding({ MOBILE_PRODUCTION_PROXY_IP: '172.31.249.3' }), /distinct usable/);
  assert.throws(() => productionBinding({ MOBILE_PRODUCTION_API_IP: '10.0.0.3' }), /distinct usable/);
  assert.throws(() => productionBinding({ MOBILE_PRODUCTION_API_IP: '172.31.249.1' }), /distinct usable/);
  assert.throws(() => productionBinding({ MOBILE_PRODUCTION_SUBNET: '192.0.2.0/28' }), /private/);
  const legacy = productionBinding({ MOBILE_LAB_PORT: '8087', MOBILE_LAB_SUBNET: '172.30.57.0/28',
    MOBILE_LAB_PROXY_IP: '172.30.57.2', MOBILE_LAB_API_IP: '172.30.57.3' });
  assert.equal(legacy.port, 8087);
  assert.equal(legacy.subnet, '172.30.57.0/28');
});
