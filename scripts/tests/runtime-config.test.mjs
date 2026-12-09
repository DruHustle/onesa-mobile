import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { validateRecoveryInvocation } from '../recovery-entrypoint.mjs';

const backup = ['backup.mjs', '--mode', 'lab', '--database', '/data/mobile.sqlite', '--output', '/backups/test.omb', '--key-file', '/run/recovery.key'];
test('maintenance commands require an explicit matching environment before accessing database paths', () => {
  assert.throws(() => validateRecoveryInvocation(backup, {}), /Set MOBILE_RECOVERY_MODE/);
  assert.throws(() => validateRecoveryInvocation(backup, {MOBILE_RECOVERY_MODE: 'production'}), /does not match/);
  assert.throws(() => validateRecoveryInvocation([...backup, '--mode', 'production'], {MOBILE_RECOVERY_MODE: 'lab'}), /repeated option/);
  assert.throws(() => validateRecoveryInvocation(['../../other.mjs'], {MOBILE_RECOVERY_MODE: 'lab'}), /Use backup/);
  assert.equal(validateRecoveryInvocation(backup, {MOBILE_RECOVERY_MODE: 'lab'}).command, 'backup.mjs');
  const production = backup.map(value => value === 'lab' ? 'production' : value);
  assert.equal(validateRecoveryInvocation(production, {MOBILE_RECOVERY_MODE: 'production'}).command, 'backup.mjs');
  assert.equal(validateRecoveryInvocation(['backup.mjs', '--help'], {}).command, 'backup.mjs');
  assert.equal(validateRecoveryInvocation(['backup.mjs', '--generate-key', '/backups/key'], {}).command, 'backup.mjs');
});

test('restore cannot use a different selected mode and help does not require database selection', () => {
  const restore = ['restore.mjs', '--mode', 'production', '--input', '/backups/test.omb', '--database', '/data/new/mobile.sqlite', '--key-file', '/run/recovery.key'];
  assert.throws(() => validateRecoveryInvocation(restore, {MOBILE_RECOVERY_MODE: 'lab'}), /does not match/);
  assert.equal(validateRecoveryInvocation(restore, {MOBILE_RECOVERY_MODE: 'production'}).command, 'restore.mjs');
  assert.equal(validateRecoveryInvocation(['restore.mjs', '--help'], {}).command, 'restore.mjs');
});

const compose = spawnSync('docker', ['compose', 'version'], {encoding: 'utf8', timeout: 5000});
const composeSkip = compose.status !== 0 ? 'Docker Compose is unavailable; hosted runtime CI executes this configuration test.' : false;

test('production Compose isolates the default project, volume, port and proxy network from the lab', {skip: composeSkip}, () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const syntheticCredentialPath = fileURLToPath(import.meta.url);
  const env = {...process.env,
    MOBILE_API_IMAGE: 'sha256:' + 'a'.repeat(64), MOBILE_GATEWAY_IMAGE: 'sha256:' + 'b'.repeat(64),
    MOBILE_PUBLIC_ORIGIN: 'https://mobile.example.test', MOBILE_ONESA_ISSUER: 'https://auth.onesa.eu/',
    MOBILE_ONESA_API_AUDIENCE: 'https://api.pasofi.mobile.onesa.eu', MOBILE_ONESA_CLIENT_ID: 'synthetic-client-reference',
    MOBILE_ONESA_SECRET_FILE: syntheticCredentialPath, MOBILE_AUTH_KEY_FILE: syntheticCredentialPath};
  for (const key of Object.keys(env)) {
    if (key === 'COMPOSE_PROJECT_NAME' || key.startsWith('MOBILE_LAB_') || key.startsWith('MOBILE_PRODUCTION_')) delete env[key];
  }

  function config(production, overrides = {}, projectName = []) {
    const args = ['compose', '--env-file', '/dev/null', ...projectName, '-f', 'infra/runtime/compose.lab.yaml',
      ...(production ? ['-f', 'infra/runtime/compose.production.yaml'] : []), 'config', '--format', 'json'];
    const result = spawnSync('docker', args, {cwd: root, env: {...env, ...overrides}, encoding: 'utf8', timeout: 10000});
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }

  const lab = config(false);
  const production = config(true);
  assert.equal(lab.name, 'onesa-mobile-lab');
  assert.equal(production.name, 'onesa-mobile-production');
  assert.equal(production.volumes['mobile-production-data'].name, 'onesa-mobile-production_mobile-production-data');
  assert.deepEqual(production.networks.private.ipam.config.map(entry => entry.subnet), ['172.31.249.0/28']);
  // Production creates only its explicitly addressed network: no default-pool allocation.
  assert.deepEqual(Object.keys(production.networks), ['private']);
  assert.deepEqual(Object.keys(production.services.web.networks), ['private']);
  assert.notEqual(production.networks.private.internal, true, 'the production gateway publishes through the private network');
  assert.deepEqual(Object.keys(lab.services.web.networks).sort(), ['ingress', 'private']);
  assert.deepEqual(production.services.web.ports.map(port => [port.host_ip, port.published, port.target]), [['127.0.0.1', '8081', 8080]]);
  assert.equal(production.services.api.ports, undefined);
  assert.equal(production.services.api.networks.private.ipv4_address, '172.31.249.3');
  assert.equal(production.services.web.networks.private.ipv4_address, '172.31.249.2');
  assert.equal(production.services.api.environment.TRUST_PROXY_IPS, '172.31.249.2');

  const legacyProduction = config(true, {
    MOBILE_LAB_PORT: '8087', MOBILE_LAB_SUBNET: '172.30.57.0/28',
    MOBILE_LAB_PROXY_IP: '172.30.57.2', MOBILE_LAB_API_IP: '172.30.57.3',
  }, ['-p', 'existing-mobile']);
  assert.equal(legacyProduction.name, 'existing-mobile');
  assert.equal(legacyProduction.volumes['mobile-production-data'].name, 'existing-mobile_mobile-production-data');
  assert.deepEqual(legacyProduction.networks.private.ipam.config.map(entry => entry.subnet), ['172.30.57.0/28']);
  assert.deepEqual(legacyProduction.services.web.ports.map(port => port.published), ['8087']);
  assert.equal(legacyProduction.services.api.networks.private.ipv4_address, '172.30.57.3');
  assert.equal(legacyProduction.services.api.environment.TRUST_PROXY_IPS, '172.30.57.2');

  const overridden = config(true, {MOBILE_LAB_PORT: '8087', MOBILE_PRODUCTION_PORT: '8088'});
  assert.deepEqual(overridden.services.web.ports.map(port => port.published), ['8088']);
});

test('actual Compose merge binds the explicitly selected existing volume and refuses missing selection', {skip: composeSkip}, () => {
  const root = fileURLToPath(new URL('../../', import.meta.url)), dir = mkdtempSync(join(tmpdir(), 'onesa-recovery-config-'));
  try {
    const keyPath = join(dir, 'synthetic.key');
    writeFileSync(keyPath, '0'.repeat(64), {mode: 0o600});
    function config(mode, selectVolume = true, overrides = {}) {
      const env = {...process.env, MOBILE_RECOVERY_MODE: mode, MOBILE_RECOVERY_DIRECTORY: dir, MOBILE_RECOVERY_KEY_FILE: keyPath,
        MOBILE_API_IMAGE: 'sha256:' + 'a'.repeat(64), MOBILE_GATEWAY_IMAGE: 'sha256:' + 'b'.repeat(64),
        MOBILE_PUBLIC_ORIGIN: 'https://mobile.example.test', MOBILE_ONESA_ISSUER: 'https://identity.example.test/api/v1/identity',
        MOBILE_ONESA_API_AUDIENCE: '', MOBILE_ONESA_CLIENT_ID: 'synthetic-client-reference',
        MOBILE_ONESA_SECRET_FILE: keyPath, MOBILE_AUTH_KEY_FILE: keyPath, ...overrides};
      delete env.MOBILE_RECOVERY_VOLUME;
      if (selectVolume) env.MOBILE_RECOVERY_VOLUME = 'synthetic-existing-' + mode + '-volume';
      const args = ['compose', '-p', 'onesa-mobile-ci-config', '-f', 'infra/runtime/compose.lab.yaml',
        ...(mode === 'production' ? ['-f', 'infra/runtime/compose.production.yaml'] : []),
        '-f', 'infra/runtime/compose.recovery.yaml', '--profile', 'maintenance', 'config', '--format', 'json'];
      return spawnSync('docker', args, {cwd: root, env, encoding: 'utf8', timeout: 10000});
    }
    for (const mode of ['lab', 'production']) {
      const result = config(mode);
      assert.equal(result.status, 0, 'Compose configuration is valid for ' + mode);
      const value = JSON.parse(result.stdout), source = value.services.recovery.volumes.find(mount => mount.target === '/data').source;
      if (mode === 'production') {
        for (const [service, expectedId] of [['api','a'], ['web','b']]) {
          assert.equal(value.services[service].image, 'sha256:' + expectedId.repeat(64));
          assert.equal(value.services[service].pull_policy, 'never');
          assert.equal(value.services[service].build, undefined);
        }
      }
      assert.equal(value.volumes[source].external, true, 'Compose must not create an empty source volume');
      assert.equal(value.volumes[source].name, 'synthetic-existing-' + mode + '-volume');
      assert.equal(value.services.recovery.environment.MOBILE_RECOVERY_MODE, mode);
      assert.equal(value.services.recovery.network_mode, 'none');
      assert.notEqual(config(mode, false).status, 0, 'No lab-volume default is allowed when selection is missing');
    }
    const managed = config('production', true, {
      MOBILE_ONESA_ISSUER: 'https://auth.onesa.eu/',
      MOBILE_ONESA_API_AUDIENCE: 'https://api.pasofi.mobile.onesa.eu',
    });
    assert.equal(managed.status, 0);
    const managedEnvironment = JSON.parse(managed.stdout).services.api.environment;
    assert.equal(managedEnvironment.ONESA_ISSUER, 'https://auth.onesa.eu/');
    assert.equal(managedEnvironment.ONESA_MOBILE_API_AUDIENCE, 'https://api.pasofi.mobile.onesa.eu');
    const legacyEnvironment = JSON.parse(config('production').stdout).services.api.environment;
    assert.equal(legacyEnvironment.ONESA_ISSUER, 'https://identity.example.test/api/v1/identity');
    assert.equal(legacyEnvironment.ONESA_MOBILE_API_AUDIENCE, '');
  } finally { rmSync(dir, {recursive: true, force: true}); }
});
