// Pre-launch gate: "All live copy (app, store listing, website, ads) passed the §7 claims check."
// Scans every user-facing string in the app screens and the server content (letters, help
// articles, legal summaries, notices, emails).

import { assert, assertEquals } from 'jsr:@std/assert@1.0.14';
import { checkClaims } from '../_shared/claims.ts';
import { HELP_ARTICLES } from '../_shared/help.ts';
import { contract, disclosure, esignConsent, privacySummary } from '../_shared/legal.ts';
import { letterExplainer, mailingChecklist, renderTemplate, templateNotices, type TemplateType } from '../_shared/templates.ts';
import { REASON_LABELS, reasonSuggestion, STRATEGY_TRADEOFFS, recommend } from '../_shared/strategy.ts';

Deno.test('claims checker catches prohibited claims and allows honest negations', () => {
  for (const bad of [
    'We guarantee removal of negative items.',
    'Boost your score by 100 points!',
    'Erase bad credit and get a clean slate.',
    'We are officially partnered with Experian.',
    'Bureaus must delete it in 30 days or it comes off automatically.',
    'Act now — offer expires tonight!',
    'Status: Winning',
  ]) assert(checkClaims(bad).length > 0, `should flag: ${bad}`);
  for (const ok of [
    'No one can guarantee a deletion or a score increase.',
    'We can’t guarantee deletions or score changes, and neither can anyone else.',
    'A missed deadline doesn’t make an item disappear by itself.',
  ]) assertEquals(checkClaims(ok), [], ok);
});

async function appCopy(): Promise<Array<{ file: string; text: string }>> {
  const root = new URL('../../../app/src/', import.meta.url);
  const out: Array<{ file: string; text: string }> = [];
  async function walk(dir: URL) {
    for await (const e of Deno.readDir(dir)) {
      const u = new URL(e.name + (e.isDirectory ? '/' : ''), dir);
      if (e.isDirectory) await walk(u);
      else if (/\.tsx?$/.test(e.name)) {
        const src = await Deno.readTextFile(u);
        // String literals and JSX text.
        const strings = [...src.matchAll(/'([^'\n]{12,})'|"([^"\n]{12,})"|`([^`]{12,})`|>([^<>{}\n]{12,})</g)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4]);
        out.push({ file: u.pathname.split('/app/src/')[1], text: strings.join('. ') });
      }
    }
  }
  await walk(root);
  return out;
}

Deno.test('§7 claims check: every app screen', async () => {
  const hits = (await appCopy()).flatMap(({ file, text }) => checkClaims(text).map((h) => `${file}: [${h.rule}] ${h.sentence}`));
  assertEquals(hits, []);
});

Deno.test('§7 claims check: letters, help, legal summaries, notices', () => {
  const texts: string[] = [];
  for (const a of HELP_ARTICLES) texts.push(a.title, a.summary, a.body);
  for (const d of [contract(), disclosure('OH'), esignConsent(), privacySummary()]) texts.push(...d.summary);
  const types: TemplateType[] = ['fcra_dispute_bureau', 'debt_validation_collector', 'goodwill_creditor', 'pay_for_delete', 'round2_followup', 'cease_and_desist'];
  for (const t of types) {
    for (const n of templateNotices(t)) texts.push(n.title, ...n.body);
    const e = letterExplainer(t, { recipient: 'Experian', item: 'the item' });
    texts.push(e.says, e.next, e.attach);
    texts.push(renderTemplate(t, { consumer_full_name: 'A B', consumer_address_line1: '1 St', consumer_address_line2: null, consumer_city: 'C', consumer_state: 'OH', consumer_zip: '43215', consumer_dob: 'x', consumer_ssn_last4: null, date_today: 'x', bureau_name: 'Experian', bureau_address_block: ['x', 'y'], creditor_name: 'C', collector_name: 'D', collector_address_block: ['x', 'y'], creditor_address_block: ['x', 'y'], account_last4: '1', item_status: 's', item_balance: '$1', date_opened: 'x', dispute_reason_user_words: 'wrong', round1_mailed_date: 'x', round1_summary: 'x', round1_received_estimate_date: 'x', offer_amount: '$1' }, { p4d_option: 'not_admitting', cnd_mode: 'full_stop', goodwill_story: 'x', goodwill_since_then: 'paid', round1_outcome: 'verified', round2_whats_new: 'x' }).text ?? '');
  }
  for (const s of mailingChecklist(types)) texts.push(s.title, ...s.items);
  texts.push(...Object.values(STRATEGY_TRADEOFFS), ...Object.values(REASON_LABELS));
  for (const code of Object.keys(REASON_LABELS)) texts.push(reasonSuggestion(code as never));
  for (const c of ['collection', 'charge_off', 'late_payment', 'hard_inquiry', 'bankruptcy']) texts.push(recommend({ item_category: c as never, user_review_status: 'unreviewed', flags: [] }).why);
  const hits = texts.flatMap((t) => checkClaims(t).map((h) => `[${h.rule}] ${h.sentence}`));
  assertEquals(hits, []);
});
