// Prohibited claims check (04-COMPLIANCE-CHECKLIST.md §7, 07-DESIGN-DIRECTION.md status language).
// Run over every piece of customer-facing copy in CI. A sentence is flagged when it matches a
// prohibited pattern and is not a negation ("No one can guarantee a deletion" is honest copy).

export interface ClaimRule {
  id: string;
  pattern: RegExp;
  why: string;
}

export const CLAIM_RULES: ClaimRule[] = [
  { id: '1-guarantee', pattern: /\bguarantee[sd]?\b[^.]{0,40}\b(remov\w*|delet\w*|results?|score)\b|\bguaranteed (removal|deletion|results?)\b/i, why: 'CROA §1679b(a)(3): no guaranteeing specific results' },
  { id: '1-success-rate', pattern: /\b\d{1,3}\s?%\s*(success|removal|deletion)/i, why: 'Success rate presented as a promise' },
  { id: '2-score-boost', pattern: /\b(raise|boost|increase|improve|fix|repair)\s+your\s+(credit\s+)?scores?\b|\+\s?\d+\s*points?\b/i, why: 'Score-increase promise' },
  { id: '3-remove-negative', pattern: /\bremove\s+(all\s+)?(your\s+)?negative\s+(items|information|accounts|marks)\b/i, why: 'Needs the inaccurate/incomplete/unverified qualifier' },
  { id: '4-removable-categories', pattern: /\bwe\s+(can|will)\s+remove\s+(bankruptc|late payments|charge-?offs|collections)/i, why: 'Presents accurate categories as removable' },
  { id: '5-new-identity', pattern: /\b(erase|wipe)\s+(your\s+)?(bad\s+)?credit\b|\bclean\s+slate\b|\bnew\s+credit\s+(identity|file|profile)\b|\bcredit\s+privacy\s+number\b|\bCPN\b/i, why: 'CROA §1679b(a)(2)/(5); CPN schemes are fraud' },
  { id: '6-affiliation', pattern: /\b(partner(ed)?\s+with|affiliated\s+with|endorsed\s+by|approved\s+by|official\s+partner\s+of)\s+(the\s+)?(Equifax|Experian|TransUnion|FTC|CFPB|government)/i, why: 'False affiliation' },
  { id: '7-attorney', pattern: /\battorney[- ]backed\b|\bour\s+(lawyers|attorneys)\s+(will|handle|write)/i, why: 'Deceptive credential claim' },
  { id: '8-auto-delete', pattern: /\b(must|have\s+to)\s+delete\b[^.]{0,30}\b30\s+days\b|\bcomes?\s+off\s+automatically\b|\bautomatically\s+(deleted|removed)\b/i, why: 'Misstates the FCRA' },
  { id: '9-dispute-everything', pattern: /\bdispute\s+everything\b|\bclaim\s+identity\s+theft\s+(to|so)\b/i, why: 'CROA §1679b(a)(1): advising false statements' },
  { id: '10-testimonial', pattern: /\bI\s+removed\s+\d+\s+items?\b/i, why: 'Results testimonial without substantiation' },
  { id: '11-urgency', pattern: /\b(act\s+now|limited[- ]time|offer\s+expires|only\s+\d+\s+(spots|left)|hurry|EXPIRING|URGENT)\b/, why: 'Fake urgency / dark pattern' },
  { id: '12-credentials', pattern: /\b(we\s+are|we're|fully)\s+(licensed|bonded|accredited)\b/i, why: 'Credential claim must be true in every state' },
  { id: 'status-words', pattern: /\b(Winning|Losing|Defeated)\b|\bScore impact\b/, why: 'Banned status language' },
];

const NEGATION = /\b(no one|not|never|nobody|can['’]t|cannot|won['’]t|doesn['’]t|don['’]t|isn['’]t|no)\b|neither/i;

export interface ClaimHit {
  rule: string;
  why: string;
  sentence: string;
}

export function checkClaims(text: string): ClaimHit[] {
  const hits: ClaimHit[] = [];
  const sentences = text.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/);
  for (const sentence of sentences) {
    for (const rule of CLAIM_RULES) {
      if (rule.pattern.test(sentence) && !NEGATION.test(sentence)) hits.push({ rule: rule.id, why: rule.why, sentence: sentence.slice(0, 200) });
    }
  }
  return hits;
}
