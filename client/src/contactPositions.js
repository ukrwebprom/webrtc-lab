import { firstFreeCell, validPosition } from '../../shared/contact-grid.js';

// Older servers send contacts without coordinates. Never render NaN positions,
// and never treat temporary display positions as persisted server data.
export function contactPositions(contacts) {
  const occupied = new Set();
  const accepted = new Set();
  const positions = [];
  contacts.forEach((contact, index) => {
    const key = `${contact.column}:${contact.row}`;
    if (validPosition(contact.column, contact.row) && !occupied.has(key)) {
      accepted.add(index);
      occupied.add(key);
      positions.push(contact);
    }
  });
  return {
    supported: accepted.size === contacts.length,
    contacts: contacts.map((contact, index) => {
      if (accepted.has(index)) return contact;
      const position = firstFreeCell(positions);
      if (!position) return contact;
      positions.push(position);
      return { ...contact, ...position };
    }),
  };
}
