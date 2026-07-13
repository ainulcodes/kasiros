-- Self-hosted email + password auth.
--
-- Global, tenant-agnostic identity table (no RLS — these rows are not owned
-- by any tenant). `tenant_user.external_id` references `auth_user.id`, so one
-- identity maps to many tenants exactly like Firebase/Supabase would model it.

CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE IF NOT EXISTS auth_user (
  id                text PRIMARY KEY,
  email             citext NOT NULL UNIQUE,                          -- case-insensitive
  password_hash     text NOT NULL,                                   -- scrypt$N$r$p$saltb64$hashb64
  email_verified_at timestamptz,
  display_name      text,
  status            text NOT NULL DEFAULT 'active',                  -- 'active' | 'disabled' | 'locked'
  last_login_at     timestamptz,
  failed_login_count int NOT NULL DEFAULT 0,
  locked_until      timestamptz,                                     -- account-level lockout after brute-force
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS auth_user_email_active
  ON auth_user (email) WHERE status = 'active';

-- Tokens for password reset and email verification. We store SHA-256 of the
-- token (the raw token is sent via email, never stored). Single-use: used_at
-- gets stamped when consumed; reuse rejected.
CREATE TABLE IF NOT EXISTS password_reset_token (
  token_hash    bytea PRIMARY KEY,
  auth_user_id  text NOT NULL REFERENCES auth_user(id),
  expires_at    timestamptz NOT NULL,
  used_at       timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS password_reset_token_user ON password_reset_token (auth_user_id);

CREATE TABLE IF NOT EXISTS email_verification_token (
  token_hash    bytea PRIMARY KEY,
  auth_user_id  text NOT NULL REFERENCES auth_user(id),
  expires_at    timestamptz NOT NULL,
  used_at       timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS email_verification_token_user ON email_verification_token (auth_user_id);

-- Login attempts log — for per-IP rate-limit + per-account lockout. Append-only.
CREATE TABLE IF NOT EXISTS login_attempt (
  id            text PRIMARY KEY,
  email         citext,
  ip            text,
  succeeded     boolean NOT NULL,
  attempted_at  timestamptz NOT NULL DEFAULT now(),
  user_agent    text
);

CREATE INDEX IF NOT EXISTS login_attempt_email_recent
  ON login_attempt (email, attempted_at DESC) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS login_attempt_ip_recent
  ON login_attempt (ip, attempted_at DESC) WHERE ip IS NOT NULL;

-- ── Grants (no RLS — these rows aren't tenant-owned) ────────────────────
GRANT SELECT, INSERT, UPDATE ON auth_user TO kasiros_app;
GRANT SELECT, INSERT, UPDATE ON password_reset_token TO kasiros_app;
GRANT SELECT, INSERT, UPDATE ON email_verification_token TO kasiros_app;
GRANT SELECT, INSERT ON login_attempt TO kasiros_app;
REVOKE DELETE ON auth_user, password_reset_token, email_verification_token, login_attempt FROM kasiros_app;
GRANT SELECT ON auth_user, password_reset_token, email_verification_token, login_attempt TO kasiros_analytics;
