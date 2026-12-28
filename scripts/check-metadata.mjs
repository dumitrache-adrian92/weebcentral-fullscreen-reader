import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const scriptPath = path.join(root, 'weebcentral-fullscreen.user.js');
const pkgPath = path.join(root, 'package.json');

const source = fs.readFileSync(scriptPath, 'utf8');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

const match = source.match(/\/\/ ==UserScript==([\s\S]*?)\/\/ ==\/UserScript==/);
if (!match) {
    console.error('Missing ==UserScript== metadata block.');
    process.exit(1);
}

const meta = {};
for (const line of match[1].split('\n')) {
    const entry = line.match(/^\/\/\s+@([\w-]+)\s+(.*)$/);
    if (entry) {
        meta[entry[1]] = entry[2].trim();
    }
}

const required = ['name', 'namespace', 'version', 'description', 'license', 'match', 'run-at', 'grant'];
const missing = required.filter((key) => !meta[key]);
if (missing.length > 0) {
    console.error(`Missing required metadata keys: ${missing.join(', ')}`);
    process.exit(1);
}

if (!/^\d+\.\d+\.\d+$/.test(meta.version)) {
    console.error(`Expected semver @version (x.y.z), got: ${meta.version}`);
    process.exit(1);
}

if (meta.version !== pkg.version) {
    console.error(`Version mismatch: userscript @version is ${meta.version}, package.json version is ${pkg.version}`);
    process.exit(1);
}

console.log(`Metadata check passed (v${meta.version}, @grant ${meta.grant}).`);
