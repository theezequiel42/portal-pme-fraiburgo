BEGIN;
CREATE SCHEMA pme;
REVOKE ALL ON SCHEMA pme FROM PUBLIC;
CREATE TABLE pme.contributions (
  request_id uuid PRIMARY KEY,
  received_at timestamptz DEFAULT now(),
  group_label text NOT NULL,
  objective text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('Geral', 'Estratégia')),
  strategy text NOT NULL,
  problem text NOT NULL,
  proposal text NOT NULL CHECK (length(btrim(proposal)) > 0),
  justification text NOT NULL
);
CREATE TABLE pme.blocked_protocols (request_id uuid PRIMARY KEY);
COMMIT;
