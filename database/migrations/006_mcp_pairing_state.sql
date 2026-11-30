BEGIN;
ALTER TABLE public.mcp_pairing_requests ADD COLUMN rejected_at timestamptz;
ALTER TABLE public.mcp_pairing_requests ADD COLUMN connection_id uuid REFERENCES public.mcp_connections(id) ON DELETE SET NULL;
ALTER TABLE public.mcp_connections ADD COLUMN verified_at timestamptz;
INSERT INTO public.schema_migrations(version) VALUES('006_mcp_pairing_state');
COMMIT;
