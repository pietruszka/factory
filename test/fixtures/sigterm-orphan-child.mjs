// A test process, not a model CLI: ignores SIGTERM, then records its pid once that handler is armed.
// The safety exit keeps it from outliving a crashed test run.
import { writeFileSync } from 'node:fs';

process.on('SIGTERM', () => {});
writeFileSync(process.argv[2], String(process.pid));
setTimeout(() => process.exit(0), 120_000);
setInterval(() => {}, 1_000);
