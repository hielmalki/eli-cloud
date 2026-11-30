BEGIN;
ALTER TABLE public.mcp_pairing_requests ADD COLUMN client_name text NOT NULL DEFAULT 'Unknown client' CHECK (length(client_name) BETWEEN 1 AND 80);
ALTER TABLE public.mcp_connections ADD COLUMN client_name text NOT NULL DEFAULT 'Unknown client' CHECK (length(client_name) BETWEEN 1 AND 80);
ALTER TABLE public.mcp_connections ADD COLUMN last_used_at timestamptz;
INSERT INTO public.schema_migrations(version) VALUES('005_mcp_connection_details');
COMMIT;
