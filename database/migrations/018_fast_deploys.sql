BEGIN;

-- Drei Arten, wie eine Version läuft:
--   image   Container-Image aus CodeBuild (bisher der einzige Weg)
--   zip     Node-App als Lambda-ZIP, ohne Docker-Build
--   static  nur Dateien, die das App-Gateway direkt aus S3 liefert, ohne Lambda
ALTER TABLE public.release_reviews
  ADD COLUMN runtime text NOT NULL DEFAULT 'image'
    CHECK (runtime IN ('image', 'zip', 'static'));

ALTER TABLE public.deployments
  ADD COLUMN runtime text NOT NULL DEFAULT 'image'
    CHECK (runtime IN ('image', 'zip', 'static')),
  -- Nur bei static: Pfad -> { "sha256": ..., "bytes": ... }. Die Zeile ist unveränderlich,
  -- dadurch kehrt eine Rücknahme genau zum früheren Stand zurück.
  ADD COLUMN static_files jsonb,
  ADD CONSTRAINT deployments_static_check CHECK ((runtime = 'static') = (static_files IS NOT NULL));

-- Kurzlebiger Nachweis für das Publish-Skript. Er gilt nur zum Veröffentlichen, nicht als
-- MCP-Sitzung, und erlischt mit der Verbindung, aus der er stammt.
CREATE TABLE public.mcp_deploy_tokens (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  connection_id uuid NOT NULL REFERENCES public.mcp_connections(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE INDEX mcp_deploy_tokens_connection ON public.mcp_deploy_tokens(connection_id);

INSERT INTO public.schema_migrations(version) VALUES ('018_fast_deploys');
COMMIT;
