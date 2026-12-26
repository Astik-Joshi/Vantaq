import { randomUUID } from 'node:crypto'
import { JobPriority } from './jobTypes'
import { reconcileRedisPostgres } from './queueCoordinator'
import { prisma } from '../lib/prisma'

interface DeadLetterRow {
  id: string
  job_id: string
  type: string
  priority: JobPriority
  payload: Record<string, unknown> | null
  failure_reason: string
  attempt_count: number
  failed_at: Date
  replay_count: number
  last_replayed_at: Date | null
  last_replayed_by: string | null
}

export async function listDeadLetters(userId: string, limit: number, offset: number) {
  return prisma.$queryRaw<DeadLetterRow[]>`
    SELECT d.id, j.id AS job_id, j.type, j.priority, d.original_payload AS payload,
      d.failure_reason, d.attempt_count, d.failed_at, d.replay_count,
      d.last_replayed_at, d.last_replayed_by
    FROM dead_letter_jobs d
    JOIN jobs j ON j.id = d.job_id
    WHERE j.submitted_by = ${userId}
    ORDER BY d.failed_at DESC
    LIMIT ${limit} OFFSET ${offset}
  `
}

export async function getDeadLetter(userId: string, deadLetterId: string) {
  const rows = await prisma.$queryRaw<DeadLetterRow[]>`
    SELECT d.id, j.id AS job_id, j.type, j.priority, d.original_payload AS payload,
      d.failure_reason, d.attempt_count, d.failed_at, d.replay_count,
      d.last_replayed_at, d.last_replayed_by
    FROM dead_letter_jobs d
    JOIN jobs j ON j.id = d.job_id
    WHERE d.id = ${deadLetterId} AND j.submitted_by = ${userId}
  `
  if (!rows[0]) return null
  const attempts = await prisma.$queryRaw`
    SELECT attempt_number, worker_id, generation, status, started_at,
      completed_at, error_message, result
    FROM job_attempts WHERE job_id = ${rows[0].job_id}
    ORDER BY attempt_number
  `
  return { ...rows[0], attempts }
}

export type DeadLetterReplayResult =
  | { kind: 'not-found' }
  | { kind: 'conflict' }
  | { kind: 'replayed'; jobId: string; duplicateRequest: boolean }

export async function replayDeadLetter(
  userId: string,
  deadLetterId: string,
  requestKey: string,
): Promise<DeadLetterReplayResult> {
  const replay = await prisma.$transaction(async transaction => {
    const previous = await transaction.$queryRaw<{
      dead_letter_id: string
      job_id: string
      submitted_by: string
    }[]>`
      SELECT r.dead_letter_id, r.job_id, j.submitted_by
      FROM dead_letter_replays r
      JOIN jobs j ON j.id = r.job_id
      WHERE r.request_key = ${requestKey}
    `
    if (previous[0]) {
      if (previous[0].dead_letter_id !== deadLetterId || previous[0].submitted_by !== userId) {
        return { kind: 'conflict' as const }
      }
      return { kind: 'replayed' as const, jobId: previous[0].job_id, duplicateRequest: true }
    }

    const letters = await transaction.$queryRaw<{
      id: string
      job_id: string
      type: string
      priority: JobPriority
      payload: Record<string, unknown> | null
      max_attempts: number
      submitted_by: string
      status: string
    }[]>`
      SELECT d.id, j.id AS job_id, j.type, j.priority,
        d.original_payload AS payload, j.max_attempts, j.submitted_by, j.status
      FROM dead_letter_jobs d
      JOIN jobs j ON j.id = d.job_id
      WHERE d.id = ${deadLetterId} AND j.submitted_by = ${userId}
      FOR UPDATE OF d, j
    `
    const letter = letters[0]
    if (!letter) return { kind: 'not-found' as const }
    if (letter.status !== 'FAILED') return { kind: 'conflict' as const }

    const replayJobId = randomUUID()
    await transaction.$executeRaw`
      INSERT INTO jobs (
        id, type, priority, payload, status, current_attempt, max_attempts,
        idempotency_key, error_message, result, created_at, submitted_by, completed_at
      ) VALUES (
        ${replayJobId}, ${letter.type}, ${letter.priority}, ${JSON.stringify(letter.payload)}::jsonb,
        'WAITING', 0, ${letter.max_attempts}, NULL, NULL, NULL, NOW(), ${userId}, NULL
      )
    `
    const inserted = await transaction.$queryRaw<{ id: string }[]>`
      INSERT INTO dead_letter_replays (id, dead_letter_id, job_id, request_key, requested_by)
      VALUES (${randomUUID()}, ${deadLetterId}, ${replayJobId}, ${requestKey}, ${userId})
      ON CONFLICT (request_key) DO NOTHING
      RETURNING id
    `
    if (!inserted.length) {
      await transaction.$executeRaw`DELETE FROM jobs WHERE id = ${replayJobId}`
      const competing = await transaction.$queryRaw<{
        dead_letter_id: string
        job_id: string
        submitted_by: string
      }[]>`
        SELECT r.dead_letter_id, r.job_id, j.submitted_by
        FROM dead_letter_replays r
        JOIN jobs j ON j.id = r.job_id
        WHERE r.request_key = ${requestKey}
      `
      if (competing[0]?.dead_letter_id === deadLetterId && competing[0]?.submitted_by === userId) {
        return { kind: 'replayed' as const, jobId: competing[0].job_id, duplicateRequest: true }
      }
      return { kind: 'conflict' as const }
    }

    await transaction.$executeRaw`
      UPDATE dead_letter_jobs
      SET replay_count = replay_count + 1, last_replayed_at = NOW(), last_replayed_by = ${userId}
      WHERE id = ${deadLetterId}
    `
    await transaction.$executeRaw`
      INSERT INTO "AuditEvent" (id, "eventType", "entityType", "entityId", action, details, "userId", "createdAt")
      VALUES (
        ${randomUUID()}, 'JOB_DEAD_LETTER_REPLAYED', 'Job', ${replayJobId},
        'replay', ${JSON.stringify({ deadLetterId, originalJobId: letter.job_id, requestKey })}::jsonb,
        ${userId}, NOW()
      )
    `
    return { kind: 'replayed' as const, jobId: replayJobId, duplicateRequest: false }
  })

  if (replay.kind !== 'replayed') return replay

  try {
    await reconcileRedisPostgres()
  } catch (error) {
    console.error(`Dead-letter replay persisted but queue reconciliation failed for ${replay.jobId}:`, error)
  }
  return replay
}
