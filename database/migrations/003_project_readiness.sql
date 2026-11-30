-- Only a trusted future MCP handshake may populate this field. No client setter.
BEGIN;
SELECT pg_advisory_xact_lock(82641001);
DO $$ BEGIN
 IF NOT EXISTS(SELECT FROM public.schema_migrations WHERE version='002_project_permissions') THEN
  RAISE EXCEPTION 'Apply 002_project_permissions first';
 END IF;
 IF EXISTS(SELECT FROM public.schema_migrations WHERE version='003_project_readiness') THEN
  RAISE EXCEPTION 'Migration 003_project_readiness has already been applied';
 END IF;
END $$;
ALTER TABLE public.projects ADD COLUMN mcp_connected_at timestamptz;
COMMENT ON COLUMN public.projects.mcp_connected_at IS 'Server-confirmed MCP handshake time; NULL means unconnected. Never accept from browser input.';
INSERT INTO public.schema_migrations(version) VALUES('003_project_readiness');
COMMIT;
