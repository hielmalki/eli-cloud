BEGIN;

ALTER TABLE public.release_builds ADD COLUMN image_uri text;

INSERT INTO public.schema_migrations(version) VALUES ('010_release_images');
COMMIT;
