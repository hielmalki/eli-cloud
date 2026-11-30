BEGIN;

-- Agents melden sich mit dem Konto des Nutzers an: per OAuth (MCP-Clients) oder per Login-Ticket
-- (Publish-Skript). Gespeichert werden ausschließlich SHA-256-Hashes der Geheimnisse.

-- Über Dynamic Client Registration angelegte Clients. Alle sind öffentlich und nutzen PKCE.
CREATE TABLE public.oauth_clients (
  client_id uuid PRIMARY KEY,
  client_name text NOT NULL CHECK (length(client_name) BETWEEN 1 AND 80),
  redirect_uris jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.oauth_authorization_codes (
  code_hash text PRIMARY KEY CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  client_id uuid NOT NULL REFERENCES public.oauth_clients(client_id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  redirect_uri text NOT NULL,
  code_challenge text NOT NULL,
  scope text NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);

-- Ein Zugang eines Agents zum Konto. Das Zugriffs-Token ist kurzlebig, das Refresh-Token wird bei
-- jeder Nutzung ersetzt. Der vorige Hash bleibt stehen, damit eine Wiederverwendung auffällt.
CREATE TABLE public.agent_tokens (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  client_id uuid REFERENCES public.oauth_clients(client_id) ON DELETE CASCADE,
  client_name text NOT NULL CHECK (length(client_name) BETWEEN 1 AND 80),
  scope text NOT NULL,
  access_hash text NOT NULL UNIQUE,
  access_expires_at timestamptz NOT NULL,
  refresh_hash text NOT NULL UNIQUE,
  refresh_expires_at timestamptz NOT NULL,
  previous_refresh_hash text,
  rotated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX agent_tokens_user ON public.agent_tokens(user_id);
CREATE INDEX agent_tokens_previous_refresh ON public.agent_tokens(previous_refresh_hash);

-- Anmeldung des Publish-Skripts: Das Ticket behält der Agent, der Browser sieht nur die Kennung der
-- Anfrage. Wer den Link kennt, kann damit also keine Tokens abholen.
CREATE TABLE public.agent_login_requests (
  ticket_hash text PRIMARY KEY CHECK (ticket_hash ~ '^[a-f0-9]{64}$'),
  approval_hash text NOT NULL UNIQUE CHECK (approval_hash ~ '^[a-f0-9]{64}$'),
  user_code text NOT NULL,
  client_name text NOT NULL CHECK (length(client_name) BETWEEN 1 AND 80),
  user_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'authorized', 'denied')),
  expires_at timestamptz NOT NULL,
  redeemed_at timestamptz
);

-- Der Nachweis für einen Upload hängt jetzt an einem Zugang und einem Projekt. Die alten Nachweise
-- gelten höchstens zehn Minuten und werden verworfen.
DELETE FROM public.mcp_deploy_tokens;
ALTER TABLE public.mcp_deploy_tokens
  DROP COLUMN connection_id,
  ADD COLUMN agent_token_id uuid NOT NULL REFERENCES public.agent_tokens(id) ON DELETE CASCADE,
  ADD COLUMN project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE;
CREATE INDEX mcp_deploy_tokens_agent ON public.mcp_deploy_tokens(agent_token_id);

-- Einmalschlüssel und Pairing gibt es nicht mehr.
DROP TABLE public.mcp_connection_keys;
DROP TABLE public.mcp_pairing_requests;

INSERT INTO public.schema_migrations(version) VALUES ('020_agent_login');
COMMIT;
