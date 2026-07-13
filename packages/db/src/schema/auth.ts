import { pgTable, text, integer, boolean, timestamp, customType } from 'drizzle-orm/pg-core';
import { idColumn } from '@kasiros/ids';

// `citext` for case-insensitive email lookup.
const citext = customType<{ data: string }>({
  dataType() { return 'citext'; }
});

const bytea = customType<{ data: Buffer; driverData: Buffer; notNull: true }>({
  dataType() { return 'bytea'; }
});

export const authUsers = pgTable('auth_user', {
  id: idColumn(),
  email: citext('email').notNull(),
  passwordHash: text('password_hash').notNull(),
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
  displayName: text('display_name'),
  status: text('status').notNull().default('active'),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  failedLoginCount: integer('failed_login_count').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

export const passwordResetTokens = pgTable('password_reset_token', {
  tokenHash: bytea('token_hash').primaryKey(),
  authUserId: text('auth_user_id').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export const emailVerificationTokens = pgTable('email_verification_token', {
  tokenHash: bytea('token_hash').primaryKey(),
  authUserId: text('auth_user_id').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export const loginAttempts = pgTable('login_attempt', {
  id: idColumn(),
  email: citext('email'),
  ip: text('ip'),
  succeeded: boolean('succeeded').notNull(),
  attemptedAt: timestamp('attempted_at', { withTimezone: true }).defaultNow().notNull(),
  userAgent: text('user_agent')
});
