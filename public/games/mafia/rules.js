import book from './rules.json' with { type:'json' }

// Conditions refer to the starting deck, never surviving or revealed roles.
export function ruleSections(size, deck, doubleSave) {
  const flags = new Set(['all', ...deck.specials, size === 12 ? 'sheriff' : 'no_sheriff',
    deck.wolves > 1 ? 'pack' : 'solo'])
  if (flags.has('witch')) flags.add(size === 6 && doubleSave ? 'double_save' : 'no_save')
  return Object.entries(book).map(([title, clauses]) => [title, clauses
    .filter(([when]) => when.split(' ').every(key => flags.has(key)))
    .map(([, text]) => text).join('')]).filter(([, text]) => text)
}
