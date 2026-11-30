BEGIN;

CREATE TABLE public.release_builds (
  release_id uuid PRIMARY KEY REFERENCES public.release_reviews(id) ON DELETE CASCADE,
  provider_id text UNIQUE,
  source_bucket text,
  source_key text,
  source_version text,
  status text NOT NULL CHECK (status IN ('starting', 'building', 'succeeded', 'failed', 'unknown')),
  started_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status NOT IN ('building', 'succeeded') OR provider_id IS NOT NULL)
);

INSERT INTO public.schema_migrations(version) VALUES ('009_release_builds');
COMMIT;
