BEGIN;

ALTER TABLE public.deployments
  ADD COLUMN release_id uuid UNIQUE REFERENCES public.release_reviews(id),
  ADD COLUMN lambda_version text;

INSERT INTO public.schema_migrations(version) VALUES ('011_lambda_deployments');
COMMIT;
