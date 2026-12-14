import fs from 'fs';
import path from 'path';
import { renderReport } from './harness/report.ts';

/** Re-render eval/results/<label>.md from its JSON (npm run render -- <label>). */
const label = process.argv[2];
if (!label) throw new Error('usage: npm run render -- <label>');
const file = path.resolve(process.cwd(), 'eval/results', `${label}.json`);
const r = JSON.parse(fs.readFileSync(file, 'utf8'));
fs.writeFileSync(file.replace(/\.json$/, '.md'), renderReport(r, r.reference ?? 'v1-hybrid'));
console.log(`rendered eval/results/${label}.md`);
