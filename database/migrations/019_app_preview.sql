BEGIN;

-- Ein Upload geht nicht mehr sofort live. Die fertige Version wartet als Vorschau ('ready'),
-- bis der Owner sie veröffentlicht.
ALTER TABLE public.deployments DROP CONSTRAINT deployments_status_check;
ALTER TABLE public.deployments ADD CONSTRAINT deployments_status_check
  CHECK (status IN ('queued', 'building', 'deploying', 'ready', 'succeeded', 'failed', 'rolled_back'));

-- Gesetzt bei Tickets und Sitzungen der Vorschau: Sie gelten für genau diese Version.
-- Leer heißt, dass die jeweils veröffentlichte Version ausgeliefert wird.
ALTER TABLE public.app_gateway_tokens
  ADD COLUMN deployment_id uuid REFERENCES public.deployments(id) ON DELETE CASCADE;

INSERT INTO public.schema_migrations(version) VALUES ('019_app_preview');
COMMIT;
