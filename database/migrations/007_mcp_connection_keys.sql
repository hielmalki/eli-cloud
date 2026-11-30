BEGIN;
CREATE TABLE public.mcp_connection_keys (
 token_hash text PRIMARY KEY,
 project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz
);
CREATE INDEX ON public.mcp_connection_keys(project_id);
INSERT INTO public.schema_migrations(version) VALUES('007_mcp_connection_keys');
COMMIT;
