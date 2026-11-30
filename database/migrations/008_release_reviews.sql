BEGIN;

CREATE TABLE public.release_reviews (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  requested_by_user_id uuid NOT NULL REFERENCES public.users(id),
  client_name text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  manifest jsonb NOT NULL,
  source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[a-f0-9]{64}$'),
  source_bytes integer NOT NULL CHECK (source_bytes > 0),
  file_count integer NOT NULL CHECK (file_count > 0),
  local_archive bytea,
  source_object_key text,
  source_object_version text,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  CHECK (
    (local_archive IS NOT NULL AND source_object_key IS NULL AND source_object_version IS NULL)
    OR (local_archive IS NULL AND source_object_key IS NOT NULL AND source_object_version IS NOT NULL)
  ),
  CHECK ((status = 'pending') = (decided_at IS NULL))
);

CREATE UNIQUE INDEX release_reviews_one_pending
  ON public.release_reviews(project_id) WHERE status = 'pending';
CREATE INDEX release_reviews_history ON public.release_reviews(project_id, created_at DESC);

INSERT INTO public.schema_migrations(version) VALUES ('008_release_reviews');
COMMIT;
