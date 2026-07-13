// ULID id generator (TECHNICAL_DESIGN §1.4 / ADR-003).
//
// All user-facing primary keys go through `newId()`. UUIDv7 is an acceptable
// alternative; UUIDv4 is forbidden on high-volume tables because random writes
// scatter B-tree pages and pessimize index locality. This module is the single
// swap point if we ever switch generators.

import { ulid } from 'ulid';
import { text } from 'drizzle-orm/pg-core';

export function newId(): string {
  return ulid();
}

// Drizzle column helper. Schema files declare `id: idColumn()` so a generator
// switch only touches this file.
//
//   import { idColumn } from '@kasiros/ids';
//   export const myTable = pgTable('my_table', {
//     id: idColumn(),
//     ...
//   });
export function idColumn(name: string = 'id') {
  return text(name).$defaultFn(newId).primaryKey();
}

// Used for FK columns referencing another ULID. Same shape, no default.
export function idRef(name: string) {
  return text(name);
}
