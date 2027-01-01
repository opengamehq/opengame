import { mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
const root = fileURLToPath(new URL('../../', import.meta.url));
const out = resolve(root, 'integrations/c/build');
await mkdir(out, { recursive: true });
// Enumerate source inputs rather than archiving a checkout that may contain
// target directories, local environment files, editor state or prior builds.
const inputs = {
  c: ['opengame.h', 'opengame.c', 'opengame.js', 'host.mjs', 'lifecycle.mjs', 'saves.mjs', 'imports.mjs', 'build.mjs', 'package.mjs', 'build-example.sh', 'build-game.sh', 'examples/main.c', 'examples/shell.html', 'examples/game.c', 'examples/game.html', 'tests/host.test.mjs', 'tests/lifecycle.test.mjs', 'tests/saves.test.mjs', 'tests/native.test.mjs', 'tests/native.c', 'README.md', 'LICENSE'],
  rust: ['Cargo.toml', 'src/lib.rs', 'src/types.rs', 'src/backend.rs', 'js/bridge.js', 'js/adapter.mjs', 'tests/bridge.test.mjs', 'README.md', 'LICENSE'],
  bevy: ['Cargo.toml', 'src/lib.rs', 'README.md', 'LICENSE'],
};
const files = Object.entries(inputs).flatMap(([name, paths]) => paths.map(path => `integrations/${name}/${path}`));
const result = spawnSync('tar', ['-czf', resolve(out, 'opengame-native-source.tgz'), '-C', root, ...files], { stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
console.log('integrations/c/build/opengame-native-source.tgz');
