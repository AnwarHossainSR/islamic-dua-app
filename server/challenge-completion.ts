import { getClient } from './db.js';
import { ApiError, type ApiRequest, requireUser } from './http.js';
import { nowIso, uuid } from './util.js';

export async function completeProgress(req: ApiRequest, progressId: string) {
  const user = requireUser(req);
  const b = (req.body ?? {}) as Record<string, unknown>;
  const tx = await getClient().transaction('write');
  try {
    const p = (
      await tx.execute({
        sql: 'SELECT * FROM user_challenge_progress WHERE id = ?',
        args: [progressId],
      })
    ).rows[0];
    if (!p) throw new ApiError(404, 'Progress not found');
    if (p.user_id !== user.id) throw new ApiError(403, 'Forbidden');
    const c = (
      await tx.execute({
        sql: 'SELECT * FROM challenge_templates WHERE id = ?',
        args: [p.challenge_id],
      })
    ).rows[0];
    if (!c) throw new ApiError(404, 'Challenge not found');
    const day = Number(b.dayNumber),
      count = Number(b.countCompleted),
      target = Number(c.daily_target_count);
    if (
      !Number.isSafeInteger(day) ||
      day < 1 ||
      day > Number(c.total_days) ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      (b.challengeId && b.challengeId !== p.challenge_id)
    )
      throw new ApiError(400, 'Invalid challenge completion');
    const completed = count >= target;
    const date = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const existing = (
      await tx.execute({
        sql: 'SELECT id, is_completed, count_completed FROM user_challenge_daily_logs WHERE user_progress_id = ? AND day_number = ?',
        args: [progressId, day],
      })
    ).rows[0];
    if (existing) {
      await tx.execute({
        sql: 'UPDATE user_challenge_daily_logs SET count_completed = ?, target_count = ?, is_completed = ?, completed_at = ?, notes = ?, mood = ? WHERE id = ?',
        args: [
          count,
          target,
          completed ? 1 : 0,
          completed ? Date.now() : null,
          String(b.notes ?? ''),
          String(b.mood ?? ''),
          existing.id,
        ],
      });
    } else {
      await tx.execute({
        sql: 'INSERT INTO user_challenge_daily_logs (id, user_progress_id, user_id, challenge_id, day_number, completion_date, count_completed, target_count, is_completed, completed_at, notes, mood) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
        args: [
          uuid(),
          progressId,
          user.id,
          p.challenge_id,
          day,
          date,
          count,
          target,
          completed ? 1 : 0,
          completed ? Date.now() : null,
          String(b.notes ?? ''),
          String(b.mood ?? ''),
        ],
      });
    }
    const delta =
      (completed ? count : 0) - (existing?.is_completed ? Number(existing.count_completed) : 0);
    const mappings = (
      await tx.execute({
        sql: 'SELECT DISTINCT activity_stat_id FROM challenge_activity_mapping WHERE challenge_id = ?',
        args: [p.challenge_id],
      })
    ).rows;
    for (const mapping of mappings) {
      if (!delta) continue;
      await tx.execute({
        sql: `INSERT INTO user_activity_stats (id, user_id, activity_stat_id, total_completed, last_completed_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, activity_stat_id) DO UPDATE SET total_completed = total_completed + excluded.total_completed, last_completed_at = excluded.last_completed_at, updated_at = ?`,
        args: [uuid(), user.id, mapping.activity_stat_id, delta, Date.now(), nowIso()],
      });
      await tx.execute({
        sql: 'UPDATE activity_stats SET total_count = total_count + ?, total_users = (SELECT count(*) FROM user_activity_stats WHERE activity_stat_id = ?), updated_at = ? WHERE id = ?',
        args: [delta, mapping.activity_stat_id, nowIso(), mapping.activity_stat_id],
      });
    }
    const logs = (
      await tx.execute({
        sql: 'SELECT day_number, is_completed, completed_at FROM user_challenge_daily_logs WHERE user_progress_id = ? ORDER BY day_number',
        args: [progressId],
      })
    ).rows;
    let streak = 0,
      longest = 0,
      total = 0,
      previous = 0;
    for (const log of logs) {
      const n = Number(log.day_number);
      if (log.is_completed) {
        total++;
        streak = n === previous + 1 ? streak + 1 : 1;
        longest = Math.max(longest, streak);
      } else streak = 0;
      previous = n;
    }
    const isChallengeCompleted = total >= Number(c.total_days);
    const last = Math.max(0, ...logs.map((l) => Number(l.completed_at || 0)));
    await tx.execute({
      sql: 'UPDATE user_challenge_progress SET current_day = ?, current_streak = ?, longest_streak = ?, total_completed_days = ?, missed_days = ?, last_completed_at = ?, status = ?, completed_at = ?, updated_at = ? WHERE id = ?',
      args: [
        Math.min(Number(c.total_days), previous + 1),
        streak,
        longest,
        total,
        logs.length - total,
        last || null,
        isChallengeCompleted ? 'completed' : 'active',
        isChallengeCompleted ? last : null,
        nowIso(),
        progressId,
      ],
    });
    await tx.execute({
      sql: 'UPDATE challenge_templates SET total_completions = total_completions + ? WHERE id = ?',
      args: [(completed ? 1 : 0) - (existing?.is_completed ? 1 : 0), p.challenge_id],
    });
    await tx.commit();
    return { success: true, isCompleted: completed, isChallengeCompleted, newStreak: streak };
  } finally {
    tx.close();
  }
}
