BEGIN;
CREATE TABLE public.mcp_pairing_requests (
 id uuid PRIMARY KEY, project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
 poll_hash text NOT NULL UNIQUE, expires_at timestamptz NOT NULL,
 approved_by uuid REFERENCES public.users(id) ON DELETE CASCADE, consumed_at timestamptz
);
CREATE TABLE public.mcp_connections (
 id uuid PRIMARY KEY, project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 token_hash text NOT NULL UNIQUE, expires_at timestamptz NOT NULL, revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON public.mcp_pairing_requests(expires_at);
CREATE INDEX ON public.mcp_connections(project_id,user_id);
INSERT INTO public.schema_migrations(version) VALUES('004_mcp_connections');
COMMIT;
