-- Phase 12 (UK GDPR): erasing an account also clears that person's name, and reasons typed about
-- them, from the activity log. The log stays append-only: the one UPDATE allowed is on
-- audit_logs, inside a transaction that opted in with
--   SET LOCAL musa.personal_data_erasure = 'on';
-- and only if nothing but before / after / metadata changes. Who did what, to which record and
-- when can't be edited. security_events still refuses every UPDATE.

CREATE OR REPLACE FUNCTION "reject_append_only_change"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('musa.retention_purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'audit_logs'
     AND current_setting('musa.personal_data_erasure', true) = 'on'
     AND (to_jsonb(NEW) - 'before' - 'after' - 'metadata')
       = (to_jsonb(OLD) - 'before' - 'after' - 'metadata') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;
