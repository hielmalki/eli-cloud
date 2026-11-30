BEGIN;

-- Ein Projekt wird in zwei Schritten gelöscht. Zuerst sperrt die Plattform es sofort ('deleting').
-- Danach baut der Worker alle AWS-Ressourcen ab und löscht erst am Ende die Datenbankzeilen.
ALTER TABLE public.projects DROP CONSTRAINT projects_access_check;
ALTER TABLE public.projects ADD CONSTRAINT projects_access_check
  CHECK (access_status IN ('enabled', 'blocked', 'archived', 'deleting'));

-- Der Auftrag zum Löschen. Er hat bewusst keinen Fremdschlüssel auf projects: Die Zeile muss das
-- Löschen des Projekts überleben, damit sichtbar bleibt, wann und von wem es gelöscht wurde.
CREATE TABLE public.project_deletions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL UNIQUE,
  project_name text NOT NULL,
  requested_by_user_id uuid NOT NULL REFERENCES public.users(id),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'done', 'failed')),
  -- Zaun-Zähler wie bei release_jobs: Wer mit einer älteren Zahl schreibt, wird abgewiesen.
  generation integer NOT NULL DEFAULT 0,
  attempt_count integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_owner text,
  lease_until timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  CHECK ((lease_owner IS NULL) = (lease_until IS NULL))
);

CREATE INDEX project_deletions_due ON public.project_deletions (status, next_attempt_at);

-- Das Audit-Protokoll ist unveränderlich (Trigger audit_events_no_mutation) und soll das Projekt
-- überleben. Ein Fremdschlüssel würde das Löschen des Projekts verhindern. Die Spalte project_id
-- bleibt als Verweis auf die ehemalige Projekt-ID erhalten.
ALTER TABLE public.audit_events DROP CONSTRAINT audit_project_id_fk;

INSERT INTO public.schema_migrations(version) VALUES ('016_project_deletion');
COMMIT;
