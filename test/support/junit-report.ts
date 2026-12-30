import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const nextReport = (cwd: string): string => join(cwd, 'reports', 'next.xml');

/** Sets the report that a fake test command writes in `cwd`. */
export function plantReport(cwd: string, xml: string): void {
  mkdirSync(join(cwd, 'reports'), { recursive: true });
  writeFileSync(nextReport(cwd), xml);
}

/** Called by a fake gate runner. Writes `reports/junit.xml` as a real test command does, when a test planted a report. */
export function writePlantedReport(cwd: string): void {
  if (existsSync(nextReport(cwd))) copyFileSync(nextReport(cwd), join(cwd, 'reports', 'junit.xml'));
}
