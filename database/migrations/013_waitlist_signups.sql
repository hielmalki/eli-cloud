BEGIN;

CREATE TABLE public.waitlist_signups (
  id uuid PRIMARY KEY,
  email text NOT NULL CHECK (email = lower(email) AND length(email) <= 256),
  source text NOT NULL CHECK (source IN ('hero', 'footer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  invited_at timestamptz
);

-- Eine Adresse nur einmal, auch bei anderer Schreibweise.
CREATE UNIQUE INDEX waitlist_signups_email_idx ON public.waitlist_signups (email);

-- Zum schnellen Finden der noch nicht eingeladenen Personen.
CREATE INDEX waitlist_signups_pending_idx ON public.waitlist_signups (created_at) WHERE invited_at IS NULL;

INSERT INTO public.schema_migrations(version) VALUES ('013_waitlist_signups');
COMMIT;
