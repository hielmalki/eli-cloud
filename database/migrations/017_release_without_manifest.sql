BEGIN;

-- Eine App braucht kein ssc.manifest.json mehr: Der Build erkennt die Art der App selbst.
-- Die Spalte bleibt für ältere Releases erhalten, neue Releases lassen sie leer.
ALTER TABLE public.release_reviews ALTER COLUMN manifest DROP NOT NULL;

INSERT INTO public.schema_migrations(version) VALUES ('017_release_without_manifest');
COMMIT;
