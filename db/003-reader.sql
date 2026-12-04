BEGIN;
DO $$ BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO pme_reader', current_database());
END $$;
GRANT USAGE ON SCHEMA pme TO pme_reader;
GRANT SELECT ON pme.contributions TO pme_reader;
ALTER ROLE pme_reader SET statement_timeout = '4s';
ALTER ROLE pme_reader SET default_transaction_read_only = 'on';
COMMIT;
