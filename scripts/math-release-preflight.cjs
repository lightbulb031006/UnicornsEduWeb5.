// Runs inside the API image without starting Nest or its scheduled jobs.
const { Client } = require('/app/node_modules/pg');
const fs = require('node:fs');
const path = require('node:path');

async function main() {
  const connectionString = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!connectionString) throw new Error('Database connection is missing');
  const url = new URL(connectionString);
  if (url.searchParams.get('pgbouncer') === 'true') {
    throw new Error('A direct database connection is required');
  }
  const client = new Client({ connectionString, connectionTimeoutMillis: 20000 });
  await client.connect();
  try {
    await client.query('BEGIN READ ONLY');
    await client.query("SET LOCAL statement_timeout = '60s'");
    const version = await client.query('SHOW server_version_num');
    const migrations = await client.query(
      'SELECT migration_name, finished_at, rolled_back_at FROM public._prisma_migrations',
    );
    if (migrations.rows.some((row) => !row.finished_at && !row.rolled_back_at)) {
      throw new Error('An unfinished production migration requires investigation');
    }
    const applied = new Set(migrations.rows.filter((row) => row.finished_at).map((row) => row.migration_name));
    const root = '/app/prisma/schema/migrations';
    const pending = fs.readdirSync(root).filter((name) => fs.existsSync(path.join(root, name, 'migration.sql')) && !applied.has(name)).sort();
    const repairs = [
      '20260818120000_backfill_achievement_import_student_dates',
      '20260818140000_remove_hallucinated_achievement_students',
    ];
    const ids = [...new Set(repairs.flatMap((name) =>
      fs.readFileSync(path.join(root, name, 'migration.sql'), 'utf8').match(/UNIST-[a-z0-9]+/g) || [],
    ))];
    const collisions = await client.query('SELECT count(*)::int AS count FROM public.student_info WHERE id = ANY($1::text[])', [ids]);
    if (collisions.rows[0].count !== 0 && repairs.some((name) => pending.includes(name))) {
      throw new Error('Tin repair IDs exist in the Math database; rollout stopped');
    }
    // October's Tin backfills rewrite tuition and wallet history. A matching
    // course name or ID on Math requires a separate impact review first.
    const oneTimeRepairs = [
      '20261002100000_backfill_one_time_course_tuition',
      '20261004000000_one_time_course_setting',
    ];
    let tinOneTimeCollisions = 0;
    if (oneTimeRepairs.some((name) => pending.includes(name))) {
      const repairSql = oneTimeRepairs.map((name) =>
        fs.readFileSync(path.join(root, name, 'migration.sql'), 'utf8'),
      ).join('\n');
      const classIds = [...new Set(repairSql.match(/UNICL-[a-z0-9]+/g) || [])];
      const studentIds = [...new Set(repairSql.match(/UNIST-[a-z0-9]+/g) || [])];
      const impact = await client.query(`SELECT
        (SELECT count(*) FROM public.courses WHERE name IN ('THPTQG', 'PREVOI')) +
        (SELECT count(*) FROM public.classes WHERE id = ANY($1::text[])) +
        (SELECT count(*) FROM public.student_info WHERE id = ANY($2::text[])) AS count`,
      [classIds, studentIds]);
      tinOneTimeCollisions = Number(impact.rows[0].count);
      if (tinOneTimeCollisions !== 0) {
        throw new Error('Tin one-time tuition backfill targets exist in the Math database; impact review required');
      }
    }
    const counts = await client.query(`SELECT
      (SELECT count(*)::int FROM public.student_info) AS students,
      (SELECT count(*)::int FROM public.users) AS users,
      (SELECT count(*)::int FROM public.classes) AS classes,
      (SELECT count(*)::int FROM public.sessions) AS sessions,
      (SELECT count(*)::int FROM public.attendance) AS attendance,
      (SELECT count(*)::int FROM public.wallet_transactions_history) AS wallet_transactions,
      (SELECT coalesce(sum(account_balance), 0)::text FROM public.student_info) AS total_wallet_balance,
      (SELECT md5(coalesce(json_agg(snapshot ORDER BY id)::text, '[]')) FROM
        (SELECT id, student_id, session_id, status, tuition_fee, transaction_id FROM public.attendance) snapshot) AS attendance_financial_digest,
      (SELECT md5(coalesce(json_agg(snapshot ORDER BY id)::text, '[]')) FROM
        (SELECT id, student_id, type, amount FROM public.wallet_transactions_history) snapshot) AS wallet_ledger_digest`);
    // These two committed migrations provision missing accounts/profiles. Predict
    // their exact additions from the untouched snapshot instead of bypassing checks.
    const eligibleAccounts = await client.query(`SELECT count(*)::int AS count
      FROM public.student_info s
      WHERE s.user_id IS NULL AND s.email IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.email = s.email)
        AND (SELECT count(*) FROM public.student_info s2
          WHERE s2.email = s.email AND s2.user_id IS NULL) = 1`);
    const eligibleProfiles = await client.query(`SELECT count(*)::int AS count
      FROM public.users u WHERE u.role_type = 'student'
        AND NOT EXISTS (SELECT 1 FROM public.student_info s WHERE s.user_id = u.id)
        AND NOT EXISTS (SELECT 1 FROM public.student_info s
          WHERE s.user_id IS NULL AND s.email IS NOT NULL AND lower(s.email) = lower(u.email))`);
    // This migration is an intentional one-time Tin credential reset. Math must
    // preserve its existing student credentials. The shell preflight records it
    // as applied only after the private backup and isolated rehearsal succeed.
    const skippedMigrations = pending.includes('20261025090000_reset_student_passwords')
      ? ['20261025090000_reset_student_passwords']
      : [];
    if (pending.includes('20261026100000_student_class_zero_tuition')) {
      const refund = await client.query(`SELECT
        EXISTS (SELECT 1 FROM public.users WHERE account_handle = $1) AND
        EXISTS (SELECT 1 FROM public.classes WHERE name = $2) AS matches`,
      ['test123', 'THPTQG 02']);
      if (refund.rows[0].matches) {
        throw new Error('Tin tuition refund targets exist in the Math database; impact review required');
      }
    }
    const expectedCounts = { ...counts.rows[0] };
    if (pending.includes('20260822150000_backfill_student_user_accounts')) {
      expectedCounts.users += eligibleAccounts.rows[0].count;
    }
    if (pending.includes('20260904090000_backfill_student_info_for_student_users')) {
      expectedCounts.students += eligibleProfiles.rows[0].count;
    }
    // Report the new release's data backfills before backup/rehearsal. Query
    // only columns already present in this database; older releases have no OJ URL.
    const releaseImpact = {};
    if (pending.includes('20261130100000_course_record_sessions')) {
      const targets = await client.query("SELECT name FROM public.courses WHERE name ILIKE '%THPT%' ORDER BY name");
      releaseImpact.recordingCourseNames = targets.rows.map((row) => row.name);
    }
    if (pending.includes('20261201100000_survey_deadline_extension_and_lesson_task_report')) {
      const targets = await client.query(`SELECT count(*)::int AS count FROM public.lesson_task
        WHERE due_date IS NOT NULL
          AND due_date >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
          AND status IN ('pending', 'in_progress')`);
      releaseImpact.lessonTaskMilestoneCount = targets.rows[0].count;
    }
    if (pending.includes('20261209090000_class_unioj_organization_urls')) {
      if (pending.includes('20261207090000_unioj_learning_stage_and_class_link')) {
        releaseImpact.existingUniojClassUrlCount = 0;
      } else {
        const targets = await client.query(`SELECT count(*)::int AS count FROM public.classes
          WHERE unioj_organization_url IS NOT NULL AND btrim(unioj_organization_url) <> ''`);
        releaseImpact.existingUniojClassUrlCount = targets.rows[0].count;
      }
    }
    await client.query('COMMIT');
    const summary = {
      postgresMajor: Math.floor(Number(version.rows[0].server_version_num) / 10000),
      pendingCount: pending.length,
      pending,
      tinRepairIdCount: ids.length,
      tinRepairCollisions: collisions.rows[0].count,
      tinOneTimeCollisions,
      skippedMigrations,
      releaseImpact,
      counts: counts.rows[0],
      expectedCounts,
    };
    if (process.argv[2] === 'prepare') {
      const env = {
        PGHOST: url.hostname,
        PGPORT: url.port || '5432',
        PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
        PGUSER: decodeURIComponent(url.username),
        PGPASSWORD: decodeURIComponent(url.password),
        PGSSLMODE: url.searchParams.get('sslmode') || 'prefer',
        PGCONNECT_TIMEOUT: '20',
      };
      if (Object.values(env).some((value) => /[\r\n]/.test(value))) throw new Error('Unsupported multiline database credential');
      fs.writeFileSync('/preflight/pg.env', Object.entries(env).map(([key, value]) => `${key}=${value}`).join('\n') + '\n', { mode: 0o600 });
      fs.writeFileSync('/preflight/before.json', JSON.stringify(summary, null, 2), { mode: 0o600 });
      fs.writeFileSync('/preflight/postgres-major', String(summary.postgresMajor), { mode: 0o600 });
    }
    console.log(JSON.stringify(summary));
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  // Driver errors can contain connection details; only emit their safe code.
  console.error(error instanceof Error && !error.code ? error.message : `Database preflight failed (${error.code || 'unknown'})`);
  process.exitCode = 1;
});
