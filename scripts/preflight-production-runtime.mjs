import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { isIPv4 } from 'node:net';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

const project = 'onesa-mobile-production';
const productionVolume = `${project}_mobile-production-data`;

function ipv4Number(address) {
  if (!isIPv4(address)) throw new Error('Production requires valid IPv4 addresses.');
  return address.split('.').reduce((value, octet) => value * 256 + Number(octet), 0);
}

function ipv4Range(cidr) {
  const [address, bits, extra] = cidr.split('/');
  if (extra !== undefined || !/^(?:[0-9]|[12][0-9]|3[0-2])$/.test(bits)) {
    throw new Error('Production requires valid IPv4 CIDR notation.');
  }
  const block = 2 ** (32 - Number(bits));
  const start = Math.floor(ipv4Number(address) / block) * block;
  return { start, end: start + block - 1 };
}

export function productionBinding(env) {
  const text = env.MOBILE_PRODUCTION_PORT || env.MOBILE_LAB_PORT || '8081';
  const port = Number(text);
  if (!/^[1-9][0-9]{0,4}$/.test(text) || port > 65535) throw new Error('Set a valid MOBILE_PRODUCTION_PORT.');
  const subnet = env.MOBILE_PRODUCTION_SUBNET || env.MOBILE_LAB_SUBNET || '172.31.249.0/28';
  const gateway = env.MOBILE_PRODUCTION_PROXY_IP || env.MOBILE_LAB_PROXY_IP || '172.31.249.2';
  const api = env.MOBILE_PRODUCTION_API_IP || env.MOBILE_LAB_API_IP || '172.31.249.3';
  const range = ipv4Range(subnet);
  const privateRanges = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'].map(ipv4Range);
  if (!privateRanges.some(network => range.start >= network.start && range.end <= network.end)) {
    throw new Error('Select a private MOBILE_PRODUCTION_SUBNET.');
  }
  if (gateway === api || [gateway, api].map(ipv4Number).some(ip => ip <= range.start + 1 || ip >= range.end)) {
    throw new Error('Select distinct usable production proxy and API addresses in the production subnet.');
  }
  return { port, subnet, range };
}

export function listeningPorts(tables) {
  return tables.flatMap(table => table.trim().split('\n').slice(1).flatMap(line => {
    const [, local, , state] = line.trim().split(/\s+/);
    return state === '0A' ? [Number.parseInt(local.split(':')[1], 16)] : [];
  }));
}

export function publishedTcpPorts(containers) {
  return containers.flatMap(ports => Object.entries(ports ?? {}).flatMap(([protocol, mappings]) =>
    protocol.endsWith('/tcp') ? (mappings ?? []).map(mapping => Number(mapping.HostPort)) : []));
}

export function verifyVacantBinding(binding, { hostPorts, publishedPorts, dockerSubnets }) {
  if (hostPorts.includes(binding.port) || publishedPorts.includes(binding.port)) {
    throw new Error(`TCP port ${binding.port} is occupied. Assign an approved vacant MOBILE_PRODUCTION_PORT before building.`);
  }
  if (dockerSubnets.filter(value => !value.includes(':')).map(ipv4Range).some(range =>
    binding.range.start <= range.end && range.start <= binding.range.end)) {
    throw new Error('The production subnet overlaps a Docker network. Assign an approved subnet, proxy IP and API IP.');
  }
}

function docker(args) {
  try {
    return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000 }).trim();
  } catch {
    throw new Error('Docker inventory could not be verified on the target host.');
  }
}

function lines(output) {
  return output ? output.split('\n') : [];
}

function inspected(ids, args) {
  return ids.length ? lines(docker([...args, ...ids])).map(line => JSON.parse(line)) : [];
}

function protectedFile(env, name, valid) {
  const path = env[name];
  try {
    if (isAbsolute(path ?? '')) {
      const stat = lstatSync(path);
      if (stat.isFile() && stat.uid === 1000 && !(stat.mode & 0o077) && stat.size <= 4096 && valid(readFileSync(path, 'utf8').trim())) return;
    }
  } catch { /* Report the setting name without exposing paths or contents. */ }
  throw new Error(`${name} must point to a readable, owner-only regular file for UID 1000 with a valid value.`);
}

function checkManagedIdentity(env) {
  if (env.MOBILE_PUBLIC_ORIGIN !== 'https://mobile.onesa.eu' || env.MOBILE_ONESA_ISSUER !== 'https://auth.onesa.eu/' ||
      env.MOBILE_ONESA_API_AUDIENCE !== 'https://api.pasofi.mobile.onesa.eu' || !env.MOBILE_ONESA_CLIENT_ID?.trim()) {
    throw new Error('Set the approved Mobile origin, managed issuer, resource audience and registered Mobile client ID.');
  }
  protectedFile(env, 'MOBILE_ONESA_SECRET_FILE', value => value.length > 0);
  protectedFile(env, 'MOBILE_AUTH_KEY_FILE', value => /^[0-9a-f]{64}$/i.test(value));
}

function run(env) {
  const binding = productionBinding(env);
  if (env.COMPOSE_PROJECT_NAME && env.COMPOSE_PROJECT_NAME !== project) {
    throw new Error(`Use the ${project} project for first-install preflight.`);
  }
  if (!docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']).startsWith('unix://') ||
      (env.DOCKER_HOST && !env.DOCKER_HOST.startsWith('unix://'))) {
    throw new Error('Run preflight on the target Linux host with its local Docker daemon.');
  }
  const hostPorts = listeningPorts(['/proc/net/tcp', '/proc/net/tcp6'].filter(path => {
    try { lstatSync(path); return true; } catch (error) { if (path.endsWith('tcp6') && error.code === 'ENOENT') return false; throw error; }
  }).map(path => readFileSync(path, 'utf8')));
  const containers = lines(docker(['ps', '-q', '--no-trunc']));
  const portMaps = inspected(containers, ['container', 'inspect', '--format', '{{json .NetworkSettings.Ports}}']);
  const publishedPorts = publishedTcpPorts(portMaps);
  const networkIds = lines(docker(['network', 'ls', '-q', '--no-trunc']));
  const dockerSubnets = inspected(networkIds, ['network', 'inspect', '--format', '{{json .IPAM.Config}}'])
    .flatMap(config => (config ?? []).flatMap(entry => entry.Subnet ? [entry.Subnet] : []));
  verifyVacantBinding(binding, { hostPorts, publishedPorts, dockerSubnets });
  if (docker(['ps', '-aq', '--filter', `label=com.docker.compose.project=${project}`]) ||
      lines(docker(['volume', 'ls', '--format', '{{.Name}}'])).includes(productionVolume)) {
    throw new Error('A Mobile production project or data volume already exists. Use the existing deployment and recovery procedure.');
  }
  checkManagedIdentity(env);
  console.log('Mobile first-install preflight passed. Confirm ingress ownership and hosted identity acceptance before connecting public traffic.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { run(process.env); }
  catch (error) {
    const message = error.code || error instanceof SyntaxError ? 'Host inventory could not be verified.' : error.message;
    console.error(`Mobile first-install preflight refused: ${message}`);
    process.exitCode = 1;
  }
}
