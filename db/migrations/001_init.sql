-- 無為の自由 (Freedom of Inaction) — 第1段階の初期スキーマ
-- PostgreSQL 16+
-- 設計書 05章「データベース構造」および DDL に基づく。

CREATE EXTENSION IF NOT EXISTS citext;

-- ---------------------------------------------------------------
-- users
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email               citext UNIQUE NOT NULL,
  password_hash       text,                  -- OAuth のみのユーザーは NULL
  email_verified_at   timestamptz,
  handle              citext UNIQUE NOT NULL,
  display_name        text NOT NULL,
  bio                 text NOT NULL DEFAULT '',
  skills              text[] NOT NULL DEFAULT '{}',
  avatar              jsonb NOT NULL DEFAULT '{}',   -- hair / outfit / colors
  profile_visibility  text NOT NULL DEFAULT 'public'
                      CHECK (profile_visibility IN ('public','friends','self')),
  presence_visibility text NOT NULL DEFAULT 'friends'
                      CHECK (presence_visibility IN ('public','friends','self')),
  status              text NOT NULL DEFAULT 'active'
                      CHECK (status IN ('active','suspended','deleted')),
  last_login_at       timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (password_hash IS NOT NULL OR email_verified_at IS NOT NULL)
);

-- ---------------------------------------------------------------
-- oauth_accounts
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS oauth_accounts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider         text NOT NULL
                   CHECK (provider IN ('google','apple','github','discord')),
  provider_user_id text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_user_id)
);

-- ---------------------------------------------------------------
-- sessions
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sessions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  ip         inet,
  user_agent text,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_user_id ON sessions (user_id);

-- ---------------------------------------------------------------
-- friendships
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS friendships (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  addressee_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  CHECK (requester_id <> addressee_id),
  UNIQUE (requester_id, addressee_id)
);
CREATE INDEX IF NOT EXISTS friendships_addressee ON friendships (addressee_id, status);

-- ---------------------------------------------------------------
-- blocks
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS blocks (
  blocker_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);

-- ---------------------------------------------------------------
-- notifications
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL,
  payload    jsonb NOT NULL DEFAULT '{}',
  read_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_user_created ON notifications (user_id, created_at DESC);

-- ---------------------------------------------------------------
-- point_transactions
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS point_transactions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount        integer NOT NULL,
  reason        text NOT NULL
                CHECK (reason IN ('login','event','project','mission','shop')),
  ref_id        text,
  balance_after integer NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS point_transactions_user_created
  ON point_transactions (user_id, created_at DESC);
-- 同じ理由・参照での二重付与を防ぐ（ログインボーナスの1日1回など）
CREATE UNIQUE INDEX IF NOT EXISTS point_transactions_once
  ON point_transactions (user_id, reason, ref_id)
  WHERE ref_id IS NOT NULL;

-- ---------------------------------------------------------------
-- login_attempts — ログイン失敗の抑制に使う
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS login_attempts (
  id         bigserial PRIMARY KEY,
  email      citext,
  ip         inet,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_attempts_email_time ON login_attempts (email, created_at DESC);

-- ---------------------------------------------------------------
-- audit_logs — 追記のみ
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_logs (
  id          bigserial PRIMARY KEY,
  actor_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  action      text NOT NULL,
  target_type text,
  target_id   text,
  ip          inet,
  metadata    jsonb NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_logs_actor_time ON audit_logs (actor_id, created_at DESC);
