import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDependencies, checkTreeShaking, checkTsrs } from './invariants/checks.mjs';

const checks = { dependencies: checkDependencies, 'tree-shaking': checkTreeShaking, tsrs: checkTsrs };
// Optional root supports isolated negative fixtures without modifying the checkout.
const [name = 'all', root = fileURLToPath(new URL('..', import.meta.url))] = process.argv.slice(2);
try {
  const resolved = resolve(root);
  if (name === 'all') await Promise.all(Object.values(checks).map((check) => check(resolved)));
  else if (checks[name]) await checks[name](resolved);
  else throw new Error(`chart-ts: unknown invariant check ${name}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
