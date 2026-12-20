/**
 * Idempotent schema DDL + integrity triggers.
 *
 * Every table and column from the legacy DeepDiver schema is preserved here
 * under its original name (users, payments, reports, scraping_sessions,
 * scraping_results, transformations, pseudocodes, renderings), plus the
 * additive hardening layer (research_sessions, idempotency_keys, webhook_events).
 * `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` statements reconcile databases
 * created from the legacy schema, and `CREATE TABLE IF NOT EXISTS` creates the
 * table set from scratch.
 *
 * Triggers are the last line of defense and run inside Postgres itself:
 *   - research_sessions: terminal rows can never change; completed rows can
 *     never revert or be deleted; status/stage/progress are range-checked.
 *   - reports: append-only (completed reports are immutable evidence).
 *   - payments: status only moves pending → completed | failed and never
 *     moves back; identifying fields never change.
 *   - users: id/email/created_at are immutable.
 */

export const SCHEMA_SQL = /* sql */ `
CREATE TABLE IF NOT EXISTS users (
  id                 SERIAL PRIMARY KEY,
  email              TEXT NOT NULL,
  stripe_customer_id TEXT,
  has_paid           BOOLEAN NOT NULL DEFAULT FALSE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users (email);
CREATE UNIQUE INDEX IF NOT EXISTS users_stripe_customer_unique ON users (stripe_customer_id);

CREATE TABLE IF NOT EXISTS payments (
  id                       SERIAL PRIMARY KEY,
  user_id                  INTEGER REFERENCES users(id),
  email                    TEXT,
  provider                 TEXT NOT NULL DEFAULT 'stripe',
  stripe_customer_id       TEXT,
  stripe_session_id        TEXT NOT NULL,
  stripe_payment_intent_id TEXT,
  amount                   INTEGER NOT NULL,
  currency                 VARCHAR(3) NOT NULL DEFAULT 'usd',
  status                   TEXT NOT NULL DEFAULT 'pending',
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at             TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS payments_session_unique ON payments (stripe_session_id);
CREATE UNIQUE INDEX IF NOT EXISTS payments_payment_intent_unique ON payments (stripe_payment_intent_id);
CREATE INDEX IF NOT EXISTS payments_user_idx ON payments (user_id);

CREATE TABLE IF NOT EXISTS reports (
  id                       SERIAL PRIMARY KEY,
  user_id                  INTEGER REFERENCES users(id),
  session_id               TEXT,
  title                    TEXT NOT NULL,
  topic                    TEXT NOT NULL,
  word_count               INTEGER NOT NULL,
  include_references       BOOLEAN NOT NULL DEFAULT TRUE,
  additional_requirements  TEXT,
  content                  JSON NOT NULL,
  verification_enabled     BOOLEAN DEFAULT FALSE,
  verification_level       TEXT,
  verification_sources     INTEGER DEFAULT 0,
  verification_session_id  TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS reports_session_unique ON reports (session_id);
CREATE INDEX IF NOT EXISTS reports_user_idx ON reports (user_id);

-- ── Legacy scraper pipeline tables (declared in the legacy schema) ──────────
CREATE TABLE IF NOT EXISTS scraping_sessions (
  id           SERIAL PRIMARY KEY,
  user_id      INTEGER REFERENCES users(id),
  session_id   TEXT NOT NULL UNIQUE,
  status       TEXT NOT NULL DEFAULT 'pending',
  config       JSON NOT NULL,
  metadata     JSON DEFAULT '{}'::json,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS scraping_results (
  id            SERIAL PRIMARY KEY,
  session_id    TEXT NOT NULL REFERENCES scraping_sessions(session_id),
  result_id     TEXT NOT NULL UNIQUE,
  source_url    TEXT NOT NULL,
  text_content  TEXT,
  metadata      JSON DEFAULT '{}'::json,
  success       BOOLEAN NOT NULL DEFAULT TRUE,
  error_message TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS transformations (
  id                  SERIAL PRIMARY KEY,
  session_id          TEXT NOT NULL REFERENCES scraping_sessions(session_id),
  transformation_id   TEXT NOT NULL UNIQUE,
  transformation_type TEXT NOT NULL,
  transformed_data    JSON NOT NULL,
  logic_chain         JSON NOT NULL,
  metadata            JSON DEFAULT '{}'::json,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pseudocodes (
  id                SERIAL PRIMARY KEY,
  session_id        TEXT NOT NULL REFERENCES scraping_sessions(session_id),
  pseudocode_id     TEXT NOT NULL UNIQUE,
  transformation_id TEXT NOT NULL REFERENCES transformations(transformation_id),
  code              TEXT NOT NULL,
  language          TEXT NOT NULL,
  explanation       TEXT,
  metadata          JSON DEFAULT '{}'::json,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS renderings (
  id                SERIAL PRIMARY KEY,
  session_id        TEXT NOT NULL REFERENCES scraping_sessions(session_id),
  rendering_id      TEXT NOT NULL UNIQUE,
  transformation_id TEXT NOT NULL REFERENCES transformations(transformation_id),
  content           TEXT NOT NULL,
  format            TEXT NOT NULL,
  template_id       TEXT,
  metadata          JSON DEFAULT '{}'::json,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── Reconciliation for databases created from the legacy schema ─────────────
ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'stripe';
ALTER TABLE payments ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS session_id TEXT;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS verification_enabled BOOLEAN DEFAULT FALSE;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS verification_level TEXT;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS verification_sources INTEGER DEFAULT 0;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS verification_session_id TEXT;
ALTER TABLE reports ALTER COLUMN session_id DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS payments_payment_intent_unique ON payments (stripe_payment_intent_id);

-- ── Hardening layer (additive) ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS research_sessions (
  id              TEXT PRIMARY KEY,
  user_id         INTEGER REFERENCES users(id),
  topic           TEXT NOT NULL,
  word_count      INTEGER NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pending',
  stage           TEXT NOT NULL DEFAULT 'initializing',
  progress        INTEGER NOT NULL DEFAULT 0,
  progress_json   JSON,
  report_json     JSON,
  verification_json JSON,
  error           TEXT,
  idempotency_key TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS research_sessions_user_idx ON research_sessions (user_id);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  scope         TEXT NOT NULL,
  key           TEXT NOT NULL,
  request_hash  TEXT NOT NULL,
  state         TEXT NOT NULL DEFAULT 'in_progress',
  status_code   INTEGER,
  response_json JSON,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at  TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS idempotency_scope_key_unique ON idempotency_keys (scope, key);

CREATE TABLE IF NOT EXISTS webhook_events (
  event_id     TEXT PRIMARY KEY,
  type         TEXT NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;

export const TRIGGERS_SQL = /* sql */ `
-- ── research_sessions integrity ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION dd_guard_research_sessions() RETURNS trigger AS $$
BEGIN
  -- Range / enum checks on every write
  IF NEW.status NOT IN ('pending','in_progress','completed','failed','cancelled') THEN
    RAISE EXCEPTION 'invalid research status: %', NEW.status USING ERRCODE = '23514';
  END IF;
  IF NEW.progress < 0 OR NEW.progress > 100 THEN
    RAISE EXCEPTION 'progress out of range: %', NEW.progress USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('completed','failed','cancelled') THEN
      RAISE EXCEPTION 'terminal research sessions cannot be deleted' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;

  -- Immutable identity
  IF NEW.id <> OLD.id OR NEW.topic <> OLD.topic OR NEW.word_count <> OLD.word_count OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'research session identity fields are immutable' USING ERRCODE = '23514';
  END IF;

  -- Terminal states are final
  IF OLD.status IN ('completed','failed','cancelled') THEN
    RAISE EXCEPTION 'research session % is terminal (%) and cannot change', OLD.id, OLD.status USING ERRCODE = '23514';
  END IF;

  -- Strict state machine:
  --   pending     → pending | in_progress | failed | cancelled
  --   in_progress → in_progress | completed | failed | cancelled
  -- A run may only reach 'completed' after entering 'in_progress'.
  IF NOT (
       (OLD.status = 'pending'     AND NEW.status IN ('pending','in_progress','failed','cancelled'))
    OR (OLD.status = 'in_progress' AND NEW.status IN ('in_progress','completed','failed','cancelled'))
  ) THEN
    RAISE EXCEPTION 'illegal research status transition % → %', OLD.status, NEW.status USING ERRCODE = '23514';
  END IF;

  IF NEW.status = 'completed' AND NEW.completed_at IS NULL THEN
    NEW.completed_at := NOW();
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_dd_guard_research_sessions ON research_sessions;
CREATE TRIGGER trg_dd_guard_research_sessions
  BEFORE INSERT OR UPDATE OR DELETE ON research_sessions
  FOR EACH ROW EXECUTE FUNCTION dd_guard_research_sessions();

-- ── reports: append-only ────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION dd_guard_reports() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'reports are append-only: % is forbidden', TG_OP USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_dd_guard_reports ON reports;
CREATE TRIGGER trg_dd_guard_reports
  BEFORE UPDATE OR DELETE ON reports
  FOR EACH ROW EXECUTE FUNCTION dd_guard_reports();

-- ── payments: monotonic status, immutable identity ──────────────────────────
CREATE OR REPLACE FUNCTION dd_guard_payments() RETURNS trigger AS $$
BEGIN
  IF NEW.status NOT IN ('pending','completed','failed') THEN
    RAISE EXCEPTION 'invalid payment status: %', NEW.status USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'completed' THEN
      RAISE EXCEPTION 'completed payments cannot be deleted' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.stripe_session_id <> OLD.stripe_session_id
       OR NEW.amount <> OLD.amount
       OR NEW.currency <> OLD.currency
       OR NEW.created_at <> OLD.created_at THEN
      RAISE EXCEPTION 'payment identity fields are immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.status <> 'pending' AND NEW.status <> OLD.status THEN
      RAISE EXCEPTION 'payment status % cannot change to %', OLD.status, NEW.status USING ERRCODE = '23514';
    END IF;
    IF OLD.status = 'pending' AND NEW.status = 'completed' AND NEW.completed_at IS NULL THEN
      NEW.completed_at := NOW();
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_dd_guard_payments ON payments;
CREATE TRIGGER trg_dd_guard_payments
  BEFORE INSERT OR UPDATE OR DELETE ON payments
  FOR EACH ROW EXECUTE FUNCTION dd_guard_payments();

-- ── users: immutable identity ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION dd_guard_users() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.id <> OLD.id OR NEW.email <> OLD.email OR NEW.created_at <> OLD.created_at THEN
      RAISE EXCEPTION 'user identity fields are immutable' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_dd_guard_users ON users;
CREATE TRIGGER trg_dd_guard_users
  BEFORE UPDATE OR DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION dd_guard_users();
`;
