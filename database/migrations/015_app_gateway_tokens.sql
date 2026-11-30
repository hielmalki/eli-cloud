BEGIN;

-- Einmal-Tickets und Browser-Sitzungen des App-Gateways. In Lambda laufen mehrere Instanzen
-- nebeneinander, deshalb liegt der Zustand in der Datenbank und nicht im Speicher eines Prozesses.
-- Gespeichert wird nur der SHA-256-Hash des Tokens, wie bei platform_sessions: Ein Auszug der
-- Tabelle reicht nicht, um sich als Nutzer auszugeben.
CREATE TABLE public.app_gateway_tokens (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  kind text NOT NULL CHECK (kind IN ('ticket', 'session')),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  -- Hash der Plattform-Sitzung, nie die Sitzungs-ID selbst (siehe platform_sessions.id).
  session_ref text NOT NULL CHECK (session_ref ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL
);

CREATE INDEX app_gateway_tokens_expiry_idx ON public.app_gateway_tokens (expires_at);

INSERT INTO public.schema_migrations(version) VALUES ('015_app_gateway_tokens');
COMMIT;
