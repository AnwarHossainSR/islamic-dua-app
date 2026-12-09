import { requirePermission } from '../authz.js';
import { completeProgress } from '../challenge-completion.js';
import { all, batch, getClient, one, run } from '../db.js';
import { ApiError, type ApiRequest, type RouteParams, type Router, requireUser } from '../http.js';
import { coerceBooleans, coerceBooleansAll, uuid } from '../util.js';

const CHALLENGE_BOOLS = ['is_active', 'is_featured'];
const PROGRESS_BOOLS = ['daily_reminder_enabled'];
const LOG_BOOLS = ['is_completed'];

export function registerChallengeRoutes(router: Router) {
  // List all active challenges merged with the current user's progress.
  router.get('/challenges', async (req: ApiRequest) => {
    const user = requireUser(req);
    const challenges = await all<Record<string, unknown>>(
      'SELECT * FROM challenge_templates WHERE is_active = 1 ORDER BY display_order'
    );
    const progresses = await all<Record<string, unknown>>(
      'SELECT * FROM user_challenge_progress WHERE user_id = ?',
      [user.id]
    );
    const byChallenge = new Map<string, Record<string, unknown>>();
    for (const p of progresses) byChallenge.set(String(p.challenge_id), p);

    return challenges.map((challenge) => {
      const c = coerceBooleans(challenge, CHALLENGE_BOOLS) as Record<string, unknown>;
      const progress = byChallenge.get(String(c.id));
      const totalDays = Number(c.total_days) || 0;
      const completedDays = Number(progress?.total_completed_days) || 0;
      const completionPercentage =
        completedDays && totalDays
          ? Math.min(Math.round((completedDays / totalDays) * 100), 100)
          : 0;
      return {
        ...c,
        user_status: progress?.status || 'not_started',
        progress_id: progress?.id,
        completed_at: progress?.completed_at,
        total_completed_days: progress?.total_completed_days || 0,
        current_day: progress?.current_day || 1,
        last_completed_at: progress?.last_completed_at,
        completion_percentage: completionPercentage,
      };
    });
  });

  router.get('/challenges/:id', async (_req, params: RouteParams) => {
    const row = await one('SELECT * FROM challenge_templates WHERE id = ?', [params.id]);
    if (!row) throw new ApiError(404, 'Challenge not found');
    return coerceBooleans(row, CHALLENGE_BOOLS);
  });

  // checkActiveProgress -> { id, status } | null for current user + challenge
  router.get('/challenges/:challengeId/active-progress', async (req: ApiRequest, params) => {
    const user = requireUser(req);
    const row = await one(
      `SELECT id, status FROM user_challenge_progress
       WHERE user_id = ? AND challenge_id = ? AND status IN ('active', 'paused') LIMIT 1`,
      [user.id, params.challengeId]
    );
    return { data: row, error: null };
  });

  router.post('/challenges/:challengeId/start', async (req: ApiRequest, params) => {
    const user = requireUser(req);
    const tx = await getClient().transaction('write');
    try {
      const challenge = (
        await tx.execute({
          sql: 'SELECT id FROM challenge_templates WHERE id = ? AND is_active = 1',
          args: [params.challengeId],
        })
      ).rows[0];
      if (!challenge) throw new ApiError(404, 'Challenge not found');
      let data = (
        await tx.execute({
          sql: "SELECT * FROM user_challenge_progress WHERE user_id = ? AND challenge_id = ? AND status IN ('active', 'paused') LIMIT 1",
          args: [user.id, params.challengeId],
        })
      ).rows[0];
      if (!data) {
        const id = uuid();
        await tx.execute({
          sql: 'INSERT INTO user_challenge_progress (id, user_id, challenge_id) VALUES (?, ?, ?)',
          args: [id, user.id, params.challengeId],
        });
        await tx.execute({
          sql: 'UPDATE challenge_templates SET total_participants = total_participants + 1 WHERE id = ?',
          args: [params.challengeId],
        });
        data = (
          await tx.execute({
            sql: 'SELECT * FROM user_challenge_progress WHERE id = ?',
            args: [id],
          })
        ).rows[0];
      }
      await tx.commit();
      return { data: coerceBooleans(data, PROGRESS_BOOLS), error: null };
    } finally {
      tx.close();
    }
  });

  router.get('/challenges/progress/:progressId', async (req: ApiRequest, params) => {
    const user = requireUser(req);
    const progress = await one<Record<string, unknown>>(
      'SELECT * FROM user_challenge_progress WHERE id = ?',
      [params.progressId]
    );
    if (!progress) throw new ApiError(404, 'Progress not found');
    if (progress.user_id !== user.id) throw new ApiError(403, 'Forbidden');
    const challenge = await one('SELECT * FROM challenge_templates WHERE id = ?', [
      progress.challenge_id as string,
    ]);
    const dailyLogs = await all(
      'SELECT * FROM user_challenge_daily_logs WHERE user_progress_id = ?',
      [params.progressId]
    );
    return {
      ...coerceBooleans(progress, PROGRESS_BOOLS),
      challenge: coerceBooleans(challenge, CHALLENGE_BOOLS),
      daily_logs: coerceBooleansAll(dailyLogs, LOG_BOOLS),
    };
  });

  router.post('/challenges/progress/:progressId/restart', async (req: ApiRequest, params) => {
    const user = requireUser(req);
    await assertOwnsProgress(user.id, params.progressId);
    await batch([
      {
        sql: `UPDATE user_challenge_progress SET
        current_day = 1, status = 'active', current_streak = 0, longest_streak = 0,
        total_completed_days = 0, missed_days = 0, completed_at = NULL, paused_at = NULL,
        last_completed_at = NULL, started_at = ?, updated_at = ? WHERE id = ?`,
        args: [nowISO(), nowISO(), params.progressId],
      },
      {
        sql: 'DELETE FROM user_challenge_daily_logs WHERE user_progress_id = ?',
        args: [params.progressId],
      },
    ]);
    // Note: restarting is not a completion — challenge_templates.total_completions
    // is only incremented in the daily-complete flow.
    return { success: true };
  });

  router.post('/challenges', async (req: ApiRequest) => {
    await requirePermission(req, 'challenges.manage');
    const d = (req.body ?? {}) as Record<string, unknown>;
    const id = uuid();
    const cols = [
      'title_bn',
      'title_ar',
      'title_en',
      'description_bn',
      'description_ar',
      'description_en',
      'arabic_text',
      'transliteration_bn',
      'translation_bn',
      'translation_en',
      'daily_target_count',
      'total_days',
      'recommended_time',
      'recommended_prayer',
      'reference',
      'fazilat_bn',
      'fazilat_ar',
      'fazilat_en',
      'difficulty_level',
      'icon',
      'color',
      'display_order',
      'is_active',
      'is_featured',
    ];
    const present = cols.filter((c) => c in d);
    const placeholders = ['id', ...present, 'created_at', 'updated_at'].map(() => '?').join(', ');
    const values = [
      id,
      ...present.map((c) =>
        c === 'is_active' || c === 'is_featured' ? (d[c] ? 1 : 0) : ((d[c] as string) ?? null)
      ),
      nowISO(),
      nowISO(),
    ];
    await run(
      `INSERT INTO challenge_templates (${['id', ...present, 'created_at', 'updated_at'].join(', ')}) VALUES (${placeholders})`,
      values as (string | number | null)[]
    );
    return coerceBooleans(
      await one('SELECT * FROM challenge_templates WHERE id = ?', [id]),
      CHALLENGE_BOOLS
    );
  });

  router.put('/challenges/:id', async (req: ApiRequest, params) => {
    await requirePermission(req, 'challenges.manage');
    const d = (req.body ?? {}) as Record<string, unknown>;
    const cols = [
      'title_bn',
      'title_ar',
      'title_en',
      'description_bn',
      'description_ar',
      'description_en',
      'arabic_text',
      'transliteration_bn',
      'translation_bn',
      'translation_en',
      'daily_target_count',
      'total_days',
      'recommended_time',
      'recommended_prayer',
      'reference',
      'fazilat_bn',
      'fazilat_ar',
      'fazilat_en',
      'difficulty_level',
      'icon',
      'color',
      'display_order',
      'is_active',
      'is_featured',
    ];
    const sets: string[] = [];
    const args: (string | number | null)[] = [];
    for (const c of cols) {
      if (c in d) {
        sets.push(`${c} = ?`);
        args.push(
          c === 'is_active' || c === 'is_featured' ? (d[c] ? 1 : 0) : ((d[c] as string) ?? null)
        );
      }
    }
    sets.push('updated_at = ?');
    args.push(nowISO(), params.id);
    await run(`UPDATE challenge_templates SET ${sets.join(', ')} WHERE id = ?`, args);
    return coerceBooleans(
      await one('SELECT * FROM challenge_templates WHERE id = ?', [params.id]),
      CHALLENGE_BOOLS
    );
  });

  router.delete('/challenges/:id', async (req: ApiRequest, params) => {
    await requirePermission(req, 'challenges.manage');
    await run('DELETE FROM challenge_templates WHERE id = ?', [params.id]);
    return { success: true };
  });

  // Complete (or update) a daily log and recompute progress.
  router.post('/challenges/progress/:progressId/complete', async (req: ApiRequest, params) => {
    return completeProgress(req, params.progressId);
  });
}

function nowISO(): string {
  return new Date().toISOString();
}

/** Ensure a progress row belongs to the given user, else 403/404. */
async function assertOwnsProgress(userId: string, progressId: string): Promise<void> {
  const row = await one<{ user_id: string }>(
    'SELECT user_id FROM user_challenge_progress WHERE id = ?',
    [progressId]
  );
  if (!row) throw new ApiError(404, 'Progress not found');
  if (row.user_id !== userId) throw new ApiError(403, 'Forbidden');
}
