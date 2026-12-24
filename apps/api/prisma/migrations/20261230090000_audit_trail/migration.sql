-- Module 12: Audit log & activity trail.
--
-- audit_log is natively partitioned by month on "occurredAt". Monthly
-- partitions (audit_log_yYYYYmMM) are created by audit_ensure_partitions(),
-- which the API calls at boot and daily; they are NOT Prisma models.
-- Entries are append-only: row triggers refuse UPDATE/DELETE and statement
-- triggers refuse TRUNCATE, even for a superuser (short of disabling the
-- trigger, which the hourly hash seals then expose). Old partitions leave
-- only through audit_drop_partition(), granted to the maintenance role.

-- CreateEnum
CREATE TYPE "AuditActorType" AS ENUM ('USER', 'SUPER_ADMIN', 'SYSTEM', 'WEBHOOK', 'CUSTOMER');
CREATE TYPE "AuditCategory" AS ENUM ('AUTH', 'STAFF', 'MENU', 'TABLES', 'ORDERS', 'PAYMENTS', 'POS', 'INVENTORY', 'SETTINGS', 'BILLING', 'SECURITY', 'EXPORT', 'SUPPORT', 'SYSTEM');
CREATE TYPE "AuditSeverity" AS ENUM ('INFO', 'NOTICE', 'WARNING', 'CRITICAL');
CREATE TYPE "AuditOutcome" AS ENUM ('SUCCESS', 'DENIED', 'FAILED');

-- Plan limits
ALTER TABLE "SubscriptionPlan" ADD COLUMN "auditAlertsEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "auditExportEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "auditRetentionDays" INTEGER NOT NULL DEFAULT 30;

UPDATE "SubscriptionPlan" SET "auditRetentionDays" = 30,  "auditExportEnabled" = true,  "auditAlertsEnabled" = true  WHERE "code" = 'TRIAL';
UPDATE "SubscriptionPlan" SET "auditRetentionDays" = 180, "auditExportEnabled" = false, "auditAlertsEnabled" = false WHERE "code" = 'BASIC';
UPDATE "SubscriptionPlan" SET "auditRetentionDays" = 730, "auditExportEnabled" = true,  "auditAlertsEnabled" = true  WHERE "code" = 'PRO';

-- Module 11's simple table becomes the legacy source for the copy below.
ALTER TABLE "AuditLog" DROP CONSTRAINT "AuditLog_actorId_fkey";
ALTER TABLE "AuditLog" DROP CONSTRAINT "AuditLog_restaurantId_fkey";
ALTER TABLE "AuditLog" RENAME TO "AuditLog_legacy";

-- The trail
CREATE TABLE "audit_log" (
    "id" VARCHAR(26) NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "restaurantId" TEXT NOT NULL,
    "actorType" "AuditActorType" NOT NULL,
    "actorId" TEXT,
    "actorName" TEXT,
    "actorRole" TEXT,
    "category" "AuditCategory" NOT NULL,
    "action" TEXT NOT NULL,
    "severity" "AuditSeverity" NOT NULL DEFAULT 'INFO',
    "outcome" "AuditOutcome" NOT NULL DEFAULT 'SUCCESS',
    "entityType" TEXT,
    "entityId" TEXT,
    "entityLabel" TEXT,
    "summary" TEXT NOT NULL,
    "changes" JSONB,
    "reason" TEXT,
    "metadata" JSONB,
    "requestId" TEXT NOT NULL,
    "method" TEXT,
    "route" TEXT,
    "statusCode" INTEGER,
    "durationMs" INTEGER,
    "ip" TEXT,
    "userAgent" TEXT,
    "deviceId" TEXT,
    "search" tsvector GENERATED ALWAYS AS (
      to_tsvector('simple', coalesce("summary", '') || ' ' || coalesce("entityLabel", '') || ' ' || coalesce("actorName", ''))
    ) STORED,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id", "occurredAt"),
    CONSTRAINT "audit_log_summary_present" CHECK (length(btrim("summary")) > 0),
    CONSTRAINT "audit_log_action_format" CHECK ("action" ~ '^[a-z0-9_]+(\.[a-z0-9_]+)+$')
) PARTITION BY RANGE ("occurredAt");

CREATE INDEX "audit_log_restaurantId_occurredAt_idx" ON "audit_log"("restaurantId", "occurredAt" DESC);
CREATE INDEX "audit_log_restaurantId_actorId_occurredAt_idx" ON "audit_log"("restaurantId", "actorId", "occurredAt" DESC);
CREATE INDEX "audit_log_restaurantId_category_occurredAt_idx" ON "audit_log"("restaurantId", "category", "occurredAt" DESC);
CREATE INDEX "audit_log_restaurantId_entityType_entityId_occurredAt_idx" ON "audit_log"("restaurantId", "entityType", "entityId", "occurredAt" DESC);
CREATE INDEX "audit_log_restaurantId_requestId_idx" ON "audit_log"("restaurantId", "requestId");
CREATE INDEX "audit_log_search_idx" ON "audit_log" USING GIN ("search");

-- Append-only guard
CREATE FUNCTION audit_refuse_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit entries are append-only (% on %)', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER audit_log_no_update_delete BEFORE UPDATE OR DELETE ON "audit_log"
  FOR EACH ROW EXECUTE FUNCTION audit_refuse_change();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON "audit_log"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_refuse_change();

-- One month's partition (+ its own TRUNCATE guard: statement triggers are
-- not inherited). Idempotent. SECURITY DEFINER so the app role, which has
-- no CREATE privilege, can still roll partitions forward.
CREATE FUNCTION audit_ensure_partition(month_start date) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  m date := date_trunc('month', month_start)::date;
  name text := format('audit_log_y%sm%s', to_char(m, 'YYYY'), to_char(m, 'MM'));
BEGIN
  IF to_regclass(format('public.%I', name)) IS NULL THEN
    EXECUTE format(
      'CREATE TABLE %I PARTITION OF "audit_log" FOR VALUES FROM (%L) TO (%L)',
      name,
      (m::timestamp AT TIME ZONE 'UTC'),
      ((m + interval '1 month')::timestamp AT TIME ZONE 'UTC')
    );
    EXECUTE format(
      'CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION audit_refuse_change()',
      name
    );
    -- Default privileges would hand the app role UPDATE/DELETE on the new
    -- month if it were read directly; take them back.
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'snapdine_app') THEN
      EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON %I FROM snapdine_app', name);
    END IF;
  END IF;
  RETURN name;
END;
$$;

-- This month and the next `months_ahead` months.
CREATE FUNCTION audit_ensure_partitions(months_ahead int DEFAULT 2) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE i int;
BEGIN
  FOR i IN 0..months_ahead LOOP
    PERFORM audit_ensure_partition((date_trunc('month', now() AT TIME ZONE 'UTC') + make_interval(months => i))::date);
  END LOOP;
END;
$$;

-- Retention: detach then drop one archived month. Only for the maintenance
-- role (granted below); refuses the current and future months.
CREATE FUNCTION audit_drop_partition(month_start date) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  m date := date_trunc('month', month_start)::date;
  name text := format('audit_log_y%sm%s', to_char(m, 'YYYY'), to_char(m, 'MM'));
  n bigint;
BEGIN
  IF m >= date_trunc('month', now() AT TIME ZONE 'UTC')::date THEN
    RAISE EXCEPTION 'refusing to drop the current or a future audit month (%)', m;
  END IF;
  IF to_regclass(format('public.%I', name)) IS NULL THEN
    RETURN 0;
  END IF;
  EXECUTE format('SELECT count(*) FROM %I', name) INTO n;
  EXECUTE format('ALTER TABLE "audit_log" DETACH PARTITION %I', name);
  EXECUTE format('DROP TABLE %I', name);
  RETURN n;
END;
$$;

-- Safety net: never lose an entry because a month's partition is missing.
CREATE TABLE "audit_log_default" PARTITION OF "audit_log" DEFAULT;
CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON "audit_log_default"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_refuse_change();

-- Partitions from the oldest legacy entry's month through two months ahead.
DO $$
DECLARE
  m date := coalesce(
    (SELECT date_trunc('month', min("createdAt"))::date FROM "AuditLog_legacy"),
    date_trunc('month', now() AT TIME ZONE 'UTC')::date
  );
BEGIN
  WHILE m <= (date_trunc('month', now() AT TIME ZONE 'UTC') + interval '2 months')::date LOOP
    PERFORM audit_ensure_partition(m);
    m := (m + interval '1 month')::date;
  END LOOP;
END;
$$;

-- Carry Module 11's entries across: before/after become a field-level diff.
INSERT INTO "audit_log" (
  "id", "occurredAt", "restaurantId", "actorType", "actorId", "actorName", "actorRole",
  "category", "action", "severity", "outcome", "entityType", "entityId",
  "summary", "changes", "metadata", "requestId"
)
SELECT
  l."id",
  l."createdAt" AT TIME ZONE 'UTC',
  l."restaurantId",
  CASE WHEN l."actorId" IS NULL THEN 'SYSTEM' ELSE 'USER' END::"AuditActorType",
  l."actorId",
  CASE WHEN u."id" IS NULL THEN NULL
       ELSE coalesce(nullif(btrim(concat_ws(' ', u."firstName", u."lastName")), ''), u."email") END,
  u."role"::text,
  'POS'::"AuditCategory",
  l."action",
  CASE WHEN l."action" IN ('pos.void', 'pos.refund', 'pos.discount') THEN 'WARNING' ELSE 'INFO' END::"AuditSeverity",
  'SUCCESS'::"AuditOutcome",
  l."entity",
  l."entityId",
  coalesce(nullif(btrim(concat_ws(' ', u."firstName", u."lastName")), ''), u."email", 'The system')
    || ' — ' || replace(substr(l."action", 5), '_', ' ') || ' (' || l."entity" || ')',
  (
    SELECT jsonb_object_agg(k, jsonb_build_object('from', l."before" -> k, 'to', l."after" -> k))
    FROM (
      SELECT jsonb_object_keys(coalesce(l."before", '{}'::jsonb)) AS k
      UNION
      SELECT jsonb_object_keys(coalesce(l."after", '{}'::jsonb))
    ) keys
    WHERE (l."before" -> k) IS DISTINCT FROM (l."after" -> k)
  ),
  CASE WHEN l."approvedById" IS NULL THEN jsonb_build_object('migrated', true)
       ELSE jsonb_build_object('migrated', true, 'approvedById', l."approvedById") END,
  'legacy-' || l."id"
FROM "AuditLog_legacy" l
LEFT JOIN "User" u ON u."id" = l."actorId";

DROP TABLE "AuditLog_legacy";

-- Hourly hash seals
CREATE TABLE "audit_seal" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "periodStart" TIMESTAMPTZ(3) NOT NULL,
    "periodEnd" TIMESTAMPTZ(3) NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "hash" TEXT NOT NULL,
    "prevSealHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_seal_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "audit_seal_restaurantId_periodStart_key" ON "audit_seal"("restaurantId", "periodStart");
CREATE TRIGGER audit_seal_no_update_delete BEFORE UPDATE OR DELETE ON "audit_seal"
  FOR EACH ROW EXECUTE FUNCTION audit_refuse_change();
CREATE TRIGGER audit_seal_no_truncate BEFORE TRUNCATE ON "audit_seal"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_refuse_change();

-- Owner settings
CREATE TABLE "AuditSettings" (
    "restaurantId" TEXT NOT NULL,
    "managerCategories" "AuditCategory"[] DEFAULT ARRAY['AUTH', 'STAFF', 'MENU', 'TABLES', 'ORDERS', 'PAYMENTS', 'POS', 'INVENTORY', 'SETTINGS', 'EXPORT', 'SYSTEM']::"AuditCategory"[],
    "alertsEnabled" BOOLEAN NOT NULL DEFAULT true,
    "alertEmail" TEXT,
    "alertChannels" TEXT[] DEFAULT ARRAY['IN_APP', 'EMAIL']::TEXT[],
    "thresholds" JSONB NOT NULL DEFAULT '{}',
    "extraLoggedReads" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "lastVerifiedAt" TIMESTAMP(3),
    "lastVerifyResult" JSONB,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AuditSettings_pkey" PRIMARY KEY ("restaurantId")
);
ALTER TABLE "AuditSettings" ADD CONSTRAINT "AuditSettings_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "AuditDeadLetter" (
    "id" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "error" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retriedAt" TIMESTAMP(3),

    CONSTRAINT "AuditDeadLetter_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AuditAlert" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "actorKey" TEXT NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "auditId" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "severity" "AuditSeverity" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditAlert_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AuditAlert_restaurantId_createdAt_idx" ON "AuditAlert"("restaurantId", "createdAt");
CREATE UNIQUE INDEX "AuditAlert_restaurantId_rule_actorKey_windowStart_key" ON "AuditAlert"("restaurantId", "rule", "actorKey", "windowStart");

-- Database roles. The application role may only add and read audit rows;
-- the maintenance role may only drop archived months. Both are NOLOGIN until
-- an operator gives them a password (see README → "Audit trail roles").
-- Skipped quietly where the migrating user can't manage roles (managed DBs).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'snapdine_app') THEN
    CREATE ROLE snapdine_app NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'snapdine_audit_maint') THEN
    CREATE ROLE snapdine_audit_maint NOLOGIN;
  END IF;

  EXECUTE format('GRANT CONNECT ON DATABASE %I TO snapdine_app, snapdine_audit_maint', current_database());
  GRANT USAGE ON SCHEMA public TO snapdine_app, snapdine_audit_maint;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO snapdine_app;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO snapdine_app;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO snapdine_app;

  REVOKE UPDATE, DELETE, TRUNCATE ON "audit_log", "audit_log_default", "audit_seal" FROM snapdine_app;
  -- …and on the months created above, before the role existed.
  PERFORM 1;
  DECLARE part record;
  BEGIN
    FOR part IN SELECT c.relname FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
                WHERE i.inhparent = '"audit_log"'::regclass LOOP
      EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON %I FROM snapdine_app', part.relname);
    END LOOP;
  END;
  REVOKE ALL ON FUNCTION audit_drop_partition(date) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION audit_drop_partition(date) TO snapdine_audit_maint;
  GRANT EXECUTE ON FUNCTION audit_ensure_partitions(int), audit_ensure_partition(date) TO snapdine_app, snapdine_audit_maint;
  GRANT SELECT ON "audit_log", "audit_seal", "SubscriptionPlan", "Restaurant" TO snapdine_audit_maint;
  GRANT INSERT ON "audit_log" TO snapdine_audit_maint;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'audit roles not created (insufficient privilege) - set them up by hand, see README';
END;
$$;
