-- Integration checks against a real PostgreSQL database. All fixtures roll back.
\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION pg_temp.expect_error(statement text, expected_state text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE caught text;
BEGIN
 BEGIN EXECUTE statement;
 EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS caught=RETURNED_SQLSTATE;
 END;
 IF caught IS DISTINCT FROM expected_state THEN
  RAISE EXCEPTION 'Expected SQLSTATE %, got % for %',expected_state,caught,statement;
 END IF;
END $$;
INSERT INTO public.users(id,cognito_issuer,cognito_subject,email) VALUES
('10000000-0000-0000-0000-000000000001','test-pool','owner','owner@example.test'),
('10000000-0000-0000-0000-000000000002','test-pool','other','other@example.test');
INSERT INTO public.projects(id,owner_user_id,created_by_user_id,name,slug) VALUES
('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','App A','schema-test-app-a'),
('30000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002','App B','schema-test-app-b');
SET CONSTRAINTS ALL IMMEDIATE;
SELECT pg_temp.expect_error($q$INSERT INTO public.users(cognito_issuer,cognito_subject,email) VALUES('test-pool','owner','duplicate@example.test')$q$,'23505');
SELECT pg_temp.expect_error($q$UPDATE public.users SET platform_role='superadmin' WHERE cognito_issuer='test-pool'$q$,'23514');
SELECT pg_temp.expect_error($q$UPDATE public.projects SET owner_user_id='10000000-0000-0000-0000-000000000099' WHERE id='30000000-0000-0000-0000-000000000001'$q$,'23503');
SELECT pg_temp.expect_error($q$DELETE FROM public.users WHERE id='10000000-0000-0000-0000-000000000001'$q$,'23503');
SELECT pg_temp.expect_error($q$INSERT INTO public.project_grants(project_id,user_id,granted_by_user_id) VALUES('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000099','10000000-0000-0000-0000-000000000001')$q$,'23503');
-- Explicit per-project sharing; no team membership is involved.
INSERT INTO public.project_grants(project_id,user_id,granted_by_user_id) VALUES
('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001');
SELECT pg_temp.expect_error($q$UPDATE public.project_grants SET revoked_at=clock_timestamp() WHERE project_id='30000000-0000-0000-0000-000000000001'$q$,'23514');
INSERT INTO public.deployments(id,project_id,version_number,created_by_user_id,source_object_key,source_object_version) VALUES
('40000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001',1,'10000000-0000-0000-0000-000000000001','test/source.zip','immutable-version');
SELECT pg_temp.expect_error($q$UPDATE public.projects SET active_deployment_id='40000000-0000-0000-0000-000000000001' WHERE id='30000000-0000-0000-0000-000000000002'$q$,'23503');
SELECT pg_temp.expect_error($q$UPDATE public.deployments SET status='succeeded' WHERE id='40000000-0000-0000-0000-000000000001'$q$,'23514');
UPDATE public.deployments SET status='succeeded',image_digest='sha256:test',finished_at=clock_timestamp() WHERE id='40000000-0000-0000-0000-000000000001';
UPDATE public.projects SET active_deployment_id='40000000-0000-0000-0000-000000000001' WHERE id='30000000-0000-0000-0000-000000000001';
INSERT INTO public.audit_events(actor_type,actor_user_id,action,project_id,request_id) VALUES
('user','10000000-0000-0000-0000-000000000001','test.created','30000000-0000-0000-0000-000000000001','schema-test');
SELECT pg_temp.expect_error($q$UPDATE public.audit_events SET action='tampered' WHERE request_id='schema-test'$q$,'42501');
SELECT pg_temp.expect_error($q$DELETE FROM public.audit_events WHERE request_id='schema-test'$q$,'42501');
SELECT pg_temp.expect_error($q$TRUNCATE public.audit_events$q$,'42501');
SELECT pg_temp.expect_error($q$INSERT INTO public.audit_events(actor_type,action,request_id) VALUES('user','missing.actor','schema-test')$q$,'23514');
INSERT INTO public.project_operations(project_id,requested_by_user_id,operation_type,idempotency_key) VALUES
('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','stop','schema-test-stop');
SELECT pg_temp.expect_error($q$INSERT INTO public.project_operations(project_id,requested_by_user_id,operation_type,idempotency_key) VALUES('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','stop','schema-test-stop')$q$,'23505');
-- Owner grants cannot be revoked, even by direct SQL. Ownership can transfer.
SELECT pg_temp.expect_error($q$UPDATE public.project_grants SET revoked_at=clock_timestamp(),revoked_by_user_id='10000000-0000-0000-0000-000000000001' WHERE project_id='30000000-0000-0000-0000-000000000001' AND user_id='10000000-0000-0000-0000-000000000001'$q$,'23514');
UPDATE public.projects SET owner_user_id='10000000-0000-0000-0000-000000000002' WHERE id='30000000-0000-0000-0000-000000000001';
SELECT pg_temp.expect_error($q$TRUNCATE public.legacy_project_workspaces$q$,'42501');
SELECT pg_temp.expect_error($q$INSERT INTO public.legacy_workspaces(name,owner_user_id) VALUES('No team','10000000-0000-0000-0000-000000000001')$q$,'42501');
DO $$ BEGIN
 IF EXISTS(SELECT FROM public.projects WHERE id='30000000-0000-0000-0000-000000000001' AND updated_at <= created_at) THEN
 RAISE EXCEPTION 'updated_at was not refreshed'; END IF;
END $$;
ROLLBACK;
\echo Platform schema integration checks passed; fixtures rolled back.
