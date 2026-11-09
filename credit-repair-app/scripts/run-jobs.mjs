// Runs the scheduled jobs function once against the local stack (reminders, billing, email, purge).
import { readFileSync } from 'node:fs';
const env = Object.fromEntries(readFileSync(new URL('../supabase/functions/.env', import.meta.url), 'utf8')
  .split('\n').filter((l) => l && !l.startsWith('#') && l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const url = `${process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'}/functions/v1/jobs${process.argv[2] ? `?now=${encodeURIComponent(process.argv[2])}` : ''}`;
const res = await fetch(url, { method: 'POST', headers: { 'x-jobs-secret': env.JOBS_SECRET } });
console.log(res.status, await res.text());
