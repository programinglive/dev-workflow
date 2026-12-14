#!/usr/bin/env node
'use strict';

/**
 * Deploy the monitor server + UI modules to the host that runs the monitor
 * service, in one command.
 *
 * WHY THIS EXISTS
 * ---------------
 * The 15 December 2026 kerja-tab deploy was a manual ritual: tar the modules,
 * scp them, discover that the service entry `monitor.cjs` is really the
 * deployed `dashboard.cjs` (ExecStart points at monitor.cjs while the repo
 * names it dashboard.cjs), copy it over the renamed name, restart the service,
 * and curl the served page to prove the new build landed. Four steps of that
 * knowledge lived in nobody's hands except the terminal history.
 *
 * This script owns that knowledge. Running it leaves the service serving the
 * repository's monitor-server, verified by a marker string from the new build.
 *
 * Usage:
 *   node scripts/deploy-monitor.cjs [--host bw-tools] [--dir /opt/devwf-monitor]
 *                                  [--service devwf-monitor.service]
 *                                  [--url http://100.77.138.14:3100]
 *                                  [--marker tab-kerja]
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function arg(name, fallback) {
  const index = process.argv.indexOf('--' + name);
  return index > 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const HOST = arg('host', 'bw-tools');
const DIR = arg('dir', '/opt/devwf-monitor');
const SERVICE = arg('service', 'devwf-monitor.service');
const URL = arg('url', 'http://100.77.138.14:3100');
const MARKER = arg('marker', 'tab-kerja');

const repoRoot = path.resolve(__dirname, '..');
const monitorDir = path.join(repoRoot, 'monitor-server');
const files = fs.readdirSync(monitorDir).filter((file) => file.endsWith('.cjs'));
if (!files.length) {
  console.error('deploy-monitor: no .cjs modules in monitor-server/');
  process.exit(2);
}

// 1. Archive the modules from the repository checkout.
const tmpTar = path.join(os.tmpdir(), 'devwf-monitor-deploy.tar');
execFileSync('tar', ['-cf', tmpTar, ...files], { cwd: monitorDir, stdio: 'inherit' });

// 2. Ship the archive to the deploy host.
execFileSync('scp', ['-o', 'BatchMode=yes', tmpTar, `${HOST}:/tmp/devwf-monitor-deploy.tar`], {
  stdio: 'inherit',
});

// 3. Unpack, apply the dashboard.cjs -> monitor.cjs rename the service expects,
//    and restart. sudo -n keeps the command non-interactive.
execFileSync(
  'ssh',
  [
    '-o',
    'BatchMode=yes',
    HOST,
    `sudo -n tar -xf /tmp/devwf-monitor-deploy.tar -C ${DIR} && ` +
      `sudo -n cp ${DIR}/dashboard.cjs ${DIR}/monitor.cjs && ` +
      `sudo -n systemctl restart ${SERVICE} && sleep 3 && systemctl is-active ${SERVICE}`,
  ],
  { stdio: 'inherit' },
);

// 4. Prove the SERVED page is the new build, not a cached old one.
const html = execFileSync('ssh', ['-o', 'BatchMode=yes', HOST, `curl -s ${URL}/`], {
  encoding: 'utf8',
});
if (!html.includes(MARKER)) {
  console.error(`deploy-monitor: served page lacks marker "${MARKER}"; the deploy may be stale`);
  process.exit(1);
}

console.log(
  `deploy-monitor: ${files.length} modules deployed to ${HOST}:${DIR}; ` +
    `service ${SERVICE} active; marker "${MARKER}" served.`,
);