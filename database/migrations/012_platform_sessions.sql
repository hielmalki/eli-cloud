BEGIN;

CREATE TABLE public.platform_sessions (
  id text PRIMARY KEY CHECK (id ~ '^[a-f0-9]{64}$'),
  data jsonb NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE INDEX platform_sessions_expiry_idx ON public.platform_sessions (expires_at);

INSERT INTO public.schema_migrations(version) VALUES ('012_platform_sessions');
COMMIT;
