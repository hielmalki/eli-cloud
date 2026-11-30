BEGIN;

-- Ein Auftrag je freigegebenem Release. Die Zeile ist zugleich die Outbox: Sie entsteht in
-- derselben Transaktion wie die Freigabe. enqueued_at bleibt leer, bis die Nachricht an SQS
-- übergeben wurde. Scheitert der Versand, holt der Abgleich ihn nach.
CREATE TABLE public.release_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  release_id uuid NOT NULL UNIQUE REFERENCES public.release_reviews(id) ON DELETE CASCADE,
  step text NOT NULL DEFAULT 'ensure_resources'
    CHECK (step IN ('ensure_resources', 'start_build', 'await_build', 'publish_version', 'activate_alias')),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'done', 'failed', 'dead', 'superseded')),
  -- Zaun-Zähler: steigt bei jedem Beanspruchen. Wer mit einer älteren Zahl schreibt, wird abgewiesen.
  generation integer NOT NULL DEFAULT 0,
  attempt_count integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_owner text,
  lease_until timestamptz,
  enqueued_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((lease_owner IS NULL) = (lease_until IS NULL))
);

-- Höchstens ein offener Auftrag je Projekt, wie bei release_reviews_one_pending.
CREATE UNIQUE INDEX release_jobs_one_open ON public.release_jobs (project_id)
  WHERE status IN ('queued', 'running');
CREATE INDEX release_jobs_due ON public.release_jobs (status, next_attempt_at);
CREATE INDEX release_jobs_unsent ON public.release_jobs (created_at)
  WHERE enqueued_at IS NULL AND status = 'queued';

-- Die AWS-Ressourcen je App. RESTRICT: Ein Projekt mit lebenden Ressourcen wird nicht stillschweigend
-- aus der Datenbank gelöscht, sonst blieben Rolle, Repository und Funktion ohne Besitzer zurück.
CREATE TABLE public.app_resources (
  project_id uuid PRIMARY KEY REFERENCES public.projects(id) ON DELETE RESTRICT,
  execution_role_arn text NOT NULL,
  build_role_arn text NOT NULL,
  repository_uri text NOT NULL,
  function_arn text NOT NULL,
  log_group_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Der Build meldet den Digest des gepushten Images. Deployt wird immer per Digest, nie per Tag.
ALTER TABLE public.release_builds ADD COLUMN image_digest text;

ALTER TABLE public.deployments ADD COLUMN rolled_back_at timestamptz;
ALTER TABLE public.deployments DROP CONSTRAINT deployments_status_check;
ALTER TABLE public.deployments ADD CONSTRAINT deployments_status_check
  CHECK (status IN ('queued', 'building', 'deploying', 'succeeded', 'failed', 'rolled_back'));

INSERT INTO public.schema_migrations(version) VALUES ('014_release_jobs');
COMMIT;
