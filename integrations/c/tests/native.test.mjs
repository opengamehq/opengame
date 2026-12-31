import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = fileURLToPath(new URL('../', import.meta.url));
test('real C pending callbacks complete once, out of order, with reentrancy and cancellation', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'opengame-c-'));
  try {
    const output = join(temp, 'native');
    const compile = spawnSync(process.env.CC || 'cc', ['-std=c11','-Wall','-Wextra','-Werror', '-I',root,
      join(root,'opengame.c'),join(root,'tests/native.c'),'-o',output], {encoding:'utf8'});
    assert.equal(compile.status, 0, compile.stderr || compile.error?.message);
    const run = spawnSync(output, [], {encoding:'utf8'});
    assert.equal(run.status, 0, run.stderr || run.error?.message);
  } finally { await rm(temp, {recursive:true,force:true}); }
});
