-- Apply as owner, after creating the unprivileged login pme_login_limiter.
BEGIN;
CREATE SCHEMA pme_auth;
REVOKE ALL ON SCHEMA pme_auth FROM PUBLIC;
CREATE TABLE pme_auth.login_attempts (
  ip_key text PRIMARY KEY CHECK (length(ip_key) = 64 AND ip_key ~ '^[0-9a-f]+$'),
  window_start timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts BETWEEN 1 AND 5)
);
CREATE INDEX login_attempts_by_window ON pme_auth.login_attempts (window_start);

CREATE FUNCTION pme_auth.consume_login_attempt(candidate text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  now_at timestamptz := statement_timestamp();
  cutoff timestamptz := now_at - interval '60 seconds';
  started_at timestamptz;
  admitted boolean;
BEGIN
  IF candidate IS NULL OR length(candidate) <> 64 OR candidate !~ '^[0-9a-f]+$' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid login key';
  END IF;

  INSERT INTO pme_auth.login_attempts AS active VALUES (candidate, now_at, 1)
  ON CONFLICT (ip_key) DO UPDATE
    SET attempts = CASE WHEN active.window_start <= cutoff THEN 1 ELSE active.attempts + 1 END,
        window_start = CASE WHEN active.window_start <= cutoff THEN now_at ELSE active.window_start END
    WHERE active.window_start <= cutoff OR active.attempts < 5
  RETURNING window_start INTO started_at;
  admitted := FOUND;

  DELETE FROM pme_auth.login_attempts WHERE ip_key IN (
    SELECT old.ip_key FROM pme_auth.login_attempts AS old
    WHERE old.window_start <= cutoff
    ORDER BY old.window_start LIMIT 100 FOR UPDATE SKIP LOCKED
  );

  IF admitted THEN RETURN 0; END IF;

  SELECT window_start INTO STRICT started_at FROM pme_auth.login_attempts WHERE ip_key = candidate;
  RETURN least(60, greatest(1, ceil(extract(epoch FROM started_at + interval '60 seconds' - now_at))::integer));
END;
$$;
REVOKE ALL ON FUNCTION pme_auth.consume_login_attempt(text) FROM PUBLIC;
GRANT USAGE ON SCHEMA pme_auth TO pme_login_limiter;
GRANT EXECUTE ON FUNCTION pme_auth.consume_login_attempt(text) TO pme_login_limiter;
DO $$ BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO pme_login_limiter', current_database());
END $$;
ALTER ROLE pme_login_limiter SET statement_timeout = '4s';
COMMIT;