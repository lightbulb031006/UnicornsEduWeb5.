const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '../apps/api/prisma/schema/migrations');
const names = fs.readdirSync(root).filter((name) =>
  fs.existsSync(path.join(root, name, 'migration.sql')),
);
const source = fs.readFileSync(path.join(__dirname, 'math-release-preflight.cjs'), 'utf8');
const oneTimeRepair = '20261004000000_one_time_course_setting';

async function runPreflight({ pending = [oneTimeRepair], impact = '0', legacyCollision = 0, studentAccounts = 0, refundTargets = false, recordingCourseNames = [], milestoneCount = 0, uniojClassUrlCount = 0 } = {}) {
  const queries = [];
  const output = [];
  let ended = false;
  const context = {
    process: { env: { DIRECT_URL: 'postgresql://test:test@localhost/test' }, argv: [] },
    URL,
    console: { log: (value) => output.push(JSON.parse(value)) },
    require: (id) => {
      if (id === 'node:path') return path.posix;
      if (id === 'node:fs') return {
        readdirSync: () => names,
        existsSync: () => true,
        readFileSync: (file) => fs.readFileSync(file.replace('/app/prisma/schema/migrations', root), 'utf8'),
      };
      if (id === '/app/node_modules/pg') return { Client: class {
        async connect() {}
        async end() { ended = true; }
        async query(sql, params) {
          queries.push({ sql, params });
          if (sql === 'SHOW server_version_num') return { rows: [{ server_version_num: '170000' }] };
          if (sql.includes('SELECT migration_name')) return { rows: names.filter((name) => !pending.includes(name)).map((migration_name) => ({ migration_name, finished_at: new Date() })) };
          if (sql.includes("name IN ('THPTQG', 'PREVOI')")) return { rows: [{ count: impact }] };
          if (sql.includes('WHERE id = ANY($1::text[])')) return { rows: [{ count: legacyCollision }] };
          if (sql.includes('FROM public.users WHERE role_type')) return { rows: [{ count: studentAccounts }] };
          if (sql.includes('AS matches')) return { rows: [{ matches: refundTargets }] };
          if (sql.includes('SELECT name FROM public.courses')) return { rows: recordingCourseNames.map((name) => ({ name })) };
          if (sql.includes('FROM public.lesson_task')) return { rows: [{ count: milestoneCount }] };
          if (sql.includes('WHERE unioj_organization_url')) return { rows: [{ count: uniojClassUrlCount }] };
          if (sql.includes('AS total_wallet_balance')) return { rows: [{ students: 35, users: 43, classes: 38, sessions: 551, attendance: 552, wallet_transactions: 222, total_wallet_balance: '-3778000', attendance_financial_digest: 'attendance', wallet_ledger_digest: 'wallet' }] };
          if (sql.includes('count(*)::int AS count')) return { rows: [{ count: 0 }] };
          return { rows: [] };
        }
      } };
      throw new Error(`Unexpected module: ${id}`);
    },
  };
  vm.createContext(context);
  vm.runInContext(source.slice(0, source.indexOf('main().catch')) + 'globalThis.result = main();', context);
  let error;
  try { await context.result; } catch (caught) { error = caught; }
  assert.equal(ended, true);
  assert.equal(queries[0].sql, 'BEGIN READ ONLY');
  assert.ok(queries.every(({ sql }) => !/\b(UPDATE|INSERT|DELETE|ALTER|DROP)\b/i.test(sql)));
  return { queries, output, error };
}

test('stops pending Tin wallet backfill when any target course or ID exists on Math', async () => {
  const { error, queries, output } = await runPreflight({ impact: '1' });
  assert.match(error.message, /impact review required/);
  assert.equal(output.length, 0);
  assert.equal(queries.some(({ sql }) => sql === 'COMMIT'), false);
  const impact = queries.find(({ sql }) => sql.includes("name IN ('THPTQG', 'PREVOI')"));
  assert.deepEqual(Array.from(impact.params[0]).sort(), ['UNICL-c1f789b32e', 'UNICL-dc32916487']);
  assert.deepEqual(Array.from(impact.params[1]).sort(), ['UNIST-9b344d2867', 'UNIST-c17f8016fe']);
});

test('stops when only the earlier name-based one-time tuition backfill is pending', async () => {
  const { error } = await runPreflight({ pending: ['20261002100000_backfill_one_time_course_tuition'], impact: '1' });
  assert.match(error.message, /impact review required/);
});

test('allows rehearsal preparation when pending Tin targets are absent', async () => {
  const { error, output, queries } = await runPreflight();
  assert.equal(error, undefined);
  assert.equal(output[0].tinOneTimeCollisions, 0);
  assert.equal(output[0].pendingCount, 1);
  assert.equal(queries.at(-1).sql, 'COMMIT');
});

test('does not block already-applied one-time backfills', async () => {
  const { error, queries } = await runPreflight({ pending: [], impact: '1' });
  assert.equal(error, undefined);
  assert.equal(queries.some(({ sql }) => sql.includes("name IN ('THPTQG', 'PREVOI')")), false);
});

test('preserves the stop for pending legacy Tin student repairs', async () => {
  const { error } = await runPreflight({ pending: ['20260818120000_backfill_achievement_import_student_dates'], legacyCollision: 1 });
  assert.match(error.message, /Tin repair IDs exist/);
});

test('reports the pending Tin password reset for a Math-safe metadata skip', async () => {
  const pending = ['20261025090000_reset_student_passwords'];
  const { error, output, queries } = await runPreflight({ pending, studentAccounts: 1 });
  assert.equal(error, undefined);
  assert.deepEqual(Array.from(output[0].skippedMigrations), pending);
  assert.equal(
    queries.some(({ sql }) => sql.includes('FROM public.users WHERE role_type')),
    false,
  );

  const applied = await runPreflight({ pending: [] });
  assert.equal(applied.error, undefined);
  assert.deepEqual(Array.from(applied.output[0].skippedMigrations), []);
});

test('stops the pending Tin refund when the target account and class exist', async () => {
  const pending = ['20261026100000_student_class_zero_tuition'];
  const { error, queries } = await runPreflight({ pending, refundTargets: true });
  assert.match(error.message, /Tin tuition refund targets exist/);
  assert.deepEqual(Array.from(queries.find(({ sql }) => sql.includes('AS matches')).params), ['test123', 'THPTQG 02']);
  assert.equal((await runPreflight({ pending })).error, undefined);
});

test('reports December backfill targets read-only before rehearsal', async () => {
  const pending = [
    '20261130100000_course_record_sessions',
    '20261201100000_survey_deadline_extension_and_lesson_task_report',
    '20261209090000_class_unioj_organization_urls',
  ];
  const { error, output } = await runPreflight({
    pending, recordingCourseNames: ['Toán THPT'], milestoneCount: 3, uniojClassUrlCount: 2,
  });
  assert.equal(error, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(output[0].releaseImpact)), {
    recordingCourseNames: ['Toán THPT'], lessonTaskMilestoneCount: 3, existingUniojClassUrlCount: 2,
  });
});

test('does not query OJ URL before its column exists, or backfills already applied', async () => {
  const { error, output, queries } = await runPreflight({ pending: [
    '20261207090000_unioj_learning_stage_and_class_link',
    '20261209090000_class_unioj_organization_urls',
  ] });
  assert.equal(error, undefined);
  assert.equal(output[0].releaseImpact.existingUniojClassUrlCount, 0);
  assert.equal(queries.some(({ sql }) => sql.includes('WHERE unioj_organization_url')), false);
  const applied = await runPreflight({ pending: [] });
  assert.deepEqual(Object.keys(applied.output[0].releaseImpact), []);
});
