// Writes synthetic sample reports (one per bureau) for trying the app: npm run samples
// They are fake data in a layout modeled on each bureau's style — not real reports.
import { makeTruth, renderReport } from './synthetic.ts';

const out = Deno.args[0] ?? '../../samples';
await Deno.mkdir(out, { recursive: true });
for (const [bureau, seed] of [['experian', 4], ['equifax', 7], ['transunion', 2]] as const) {
  const truth = makeTruth(bureau, seed);
  // Use the same consumer on every sample so they read as one person's three reports.
  truth.consumer = { name: 'JORDAN A RIVERA', aka: 'JORDAN RIVERA', address: '42 ELM ST APT 3', cityStateZip: 'COLUMBUS, OH 43215', prevAddress: '17 OAK AVE, DAYTON, OH 45402', employer: 'ACME LOGISTICS' };
  const file = `${out}/sample-${bureau}-report.pdf`;
  await Deno.writeFile(file, await renderReport(truth, seed));
  console.log(`wrote ${file} (${truth.accounts.filter((a) => a.negative).length} negative items)`);
}
