-- Run once as schema owner, after creating the non-owner role pme_writer.
BEGIN;
DO $$ BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO pme_writer', current_database());
END $$;
GRANT USAGE ON SCHEMA pme TO pme_writer;
GRANT SELECT ON pme.contributions, pme.blocked_protocols TO pme_writer;
GRANT INSERT (request_id, group_label, objective, mode, strategy, problem, proposal, justification)
  ON pme.contributions TO pme_writer;
ALTER ROLE pme_writer SET statement_timeout = '4s';
COMMIT;
