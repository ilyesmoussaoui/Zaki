#!/bin/sh
# Runs once, when the database volume is empty.
set -eu
secrets="${SECRETS_DIR:-/run/secrets}"

psql -v ON_ERROR_STOP=1 --username "${POSTGRES_USER:-postgres}" --dbname "$POSTGRES_DB" \
  -v owner_pw="$(cat "$secrets/db_owner_password")" \
  -v app_pw="$(cat "$secrets/db_app_password")" \
  -v platform_pw="$(cat "$secrets/db_platform_password")" \
  -v readonly_pw="$(cat "$secrets/db_readonly_password")" \
  -v db="$POSTGRES_DB" <<'SQL'
CREATE ROLE zaki_owner    LOGIN PASSWORD :'owner_pw'    NOSUPERUSER NOBYPASSRLS;
CREATE ROLE zaki_app      LOGIN PASSWORD :'app_pw'      NOSUPERUSER NOBYPASSRLS;
CREATE ROLE zaki_platform LOGIN PASSWORD :'platform_pw' NOSUPERUSER NOBYPASSRLS;
CREATE ROLE zaki_readonly LOGIN PASSWORD :'readonly_pw' NOSUPERUSER NOBYPASSRLS;
ALTER ROLE zaki_readonly SET default_transaction_read_only = on;

ALTER DATABASE :"db" OWNER TO zaki_owner;
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO zaki_app, zaki_platform, zaki_readonly;

-- Lets one owner function, zaki_load_rows, fill an empty server with an existing history.
GRANT SET ON PARAMETER session_replication_role TO zaki_owner;

ALTER SCHEMA public OWNER TO zaki_owner;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO zaki_app, zaki_platform, zaki_readonly;

-- No DELETE by default. A migration grants it table by table, for drafts and
-- other working data, and never for a fiscal table.
ALTER DEFAULT PRIVILEGES FOR ROLE zaki_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE ON TABLES TO zaki_app, zaki_platform;
ALTER DEFAULT PRIVILEGES FOR ROLE zaki_owner IN SCHEMA public
  GRANT SELECT ON TABLES TO zaki_readonly;
ALTER DEFAULT PRIVILEGES FOR ROLE zaki_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO zaki_app, zaki_platform;
SQL
