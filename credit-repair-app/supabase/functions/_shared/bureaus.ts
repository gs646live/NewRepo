// BureauAddressBook — static, versioned in code (02-DATA-MODEL.md → Supporting data).
//
// Verify these addresses against each bureau's official dispute page at build time and at every
// template review — bureaus change P.O. boxes. Changing an address requires bumping `version` and
// adding a changelog line. Letters already generated keep the address frozen in their merge snapshot.

export type Bureau = 'equifax' | 'experian' | 'transunion';

export interface BureauAddress {
  bureau: Bureau;
  name: string;
  version: number;
  lines: string[];
}

export const BUREAU_ADDRESS_BOOK: Record<Bureau, BureauAddress> = {
  equifax: {
    bureau: 'equifax',
    name: 'Equifax',
    version: 1,
    lines: ['Equifax Information Services LLC', 'P.O. Box 105069', 'Atlanta, GA 30348-5069'],
  },
  experian: {
    bureau: 'experian',
    name: 'Experian',
    version: 1,
    lines: ['Experian', 'P.O. Box 4500', 'Allen, TX 75013'],
  },
  transunion: {
    bureau: 'transunion',
    name: 'TransUnion',
    version: 1,
    lines: ['TransUnion LLC', 'Consumer Dispute Center', 'P.O. Box 2000', 'Chester, PA 19016'],
  },
};

export const ADDRESS_BOOK_CHANGELOG = [
  'v1 (2026-11-08): initial addresses from 03-LETTER-TEMPLATES.md. Verify against each bureau’s site before launch.',
];

export const BUREAUS: Bureau[] = ['equifax', 'experian', 'transunion'];

export function bureauName(b: string): string {
  return BUREAU_ADDRESS_BOOK[b as Bureau]?.name ?? 'the bureau';
}

export function addressId(b: Bureau): string {
  return `${b}@${BUREAU_ADDRESS_BOOK[b].version}`;
}
