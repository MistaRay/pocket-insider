// Deck rules, shared by the builder and the server. A card is [set, number, name, kind, types, copies].
export const SIZE = 20, COPIES = 2;

/** Everything still wrong with a deck, most useful first. Empty means it is legal. */
export function checkDeck(cards, energy = '') {
  const problems = [], names = new Map();
  let total = 0;
  for (const c of cards) {
    if (!Number.isInteger(c[5]) || c[5] < 1) return ['The number of copies is not valid.'];
    total += c[5];
    names.set(c[2], (names.get(c[2]) || 0) + c[5]);
  }
  for (const [name, n] of names) if (n > COPIES) problems.push(`Only ${COPIES} copies of ${name} are allowed.`);
  if (total < SIZE) problems.push(`Add ${SIZE - total} more ${SIZE - total === 1 ? 'card' : 'cards'}.`);
  if (total > SIZE) problems.push(`Remove ${total - SIZE} ${total - SIZE === 1 ? 'card' : 'cards'}.`);
  if (total && !cards.some((c) => c[3] === '0')) problems.push('Add at least one Basic Pokémon.');
  if (energy.length > 3) problems.push('Pick up to 3 Energy types.');
  return problems;
}
