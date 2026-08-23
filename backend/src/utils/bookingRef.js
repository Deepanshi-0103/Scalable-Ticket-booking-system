import { customAlphabet } from 'nanoid';

// Unambiguous alphabet (no 0/O/1/I) — human-readable booking references, e.g. "TB-7K4Q9XAB"
const nanoid = customAlphabet('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', 8);

export function generateBookingRef() {
  return `TB-${nanoid()}`;
}
