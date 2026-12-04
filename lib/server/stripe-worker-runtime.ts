// Server-only candidate runtime control. No provider or database transport is
// created here. The authorized worker must inject a trusted RPC adapter.
// Phase adapters must await all work and checkpoint before new claims/calls.
// A cooperative budget is NOT cancellation or fencing of an in-flight request.

export type WorkerPhaseName = 'setup' | 'orderPayments' | 'orderRefunds'
export type WorkerMetric =
  | 'processed'
  | 'retried'
  | 'needsAttention'
  | 'recovered'
  | 'pending'
  | 'prepared'
  | 'skipped'
type Counts = Record<WorkerMetric, number>
type PhaseState = 'not_started' | 'disabled' | 'completed' | 'failed' | 'budget_interrupted'
type PhaseReceipt = Counts & { state: PhaseState; countsComplete: boolean }
type FinalStatus = 'completed' | 'idle' | 'disabled' | 'degraded' | 'failed'
export type RuntimeRpcArgs = {
  p_action: 'start' | 'finish'
  p_worker: 'stripe_worker'
  p_platform: string
  p_token: string | null
  p_value: Record<string, unknown>
}
export type RuntimeRpc = (
  name: 'marketplace_worker_observability',
  args: RuntimeRpcArgs
) => Promise<{ data: unknown; error: unknown }>
export type WorkerPhaseControl = {
  // Call before starting a new claim or independent provider operation.
  // Finish/reconcile already claimed work before returning from the phase.
  canStartWork: () => boolean
  // Record only outcomes already confirmed by the relevant authoritative RPC.
  record: (metric: WorkerMetric, count?: number) => void
  // A lost/ambiguous receipt means the numerical counts are only lower bounds.
  markOutcomeUnknown: () => void
}
export type WorkerPhase = (control: WorkerPhaseControl) => Promise<void>
export type RuntimeOptions = {
  platform: string
  enabled: boolean
  rpc: RuntimeRpc
  phases: Record<WorkerPhaseName, WorkerPhase | null>
  budgetMs?: number
  clock?: { wall: () => number; monotonic: () => number }
}
export type RuntimeResult =
  | { runId: string; status: 'busy'; skippedDueToLease: true }
  | { runId: string; status: FinalStatus; skippedDueToLease: false;
      budgetInterrupted: boolean; processedCount: number; retryCount: number;
      needsAttentionCount: number; errorCodes: string[];
      phases: Record<WorkerPhaseName, PhaseReceipt> }

const phaseNames: WorkerPhaseName[] = ['setup', 'orderPayments', 'orderRefunds']
const metricNames: WorkerMetric[] = ['processed', 'retried', 'needsAttention', 'recovered', 'pending', 'prepared', 'skipped']
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LEASE_RESERVE_MS = 90000
const DEFAULT_BUDGET_MS = 60000
const MAX_BUDGET_MS = 120000
const MAX_COUNTER = 1000000

function emptyPhase(state: PhaseState): PhaseReceipt {
  return { state, countsComplete: state === 'disabled', processed: 0, retried: 0,
    needsAttention: 0, recovered: 0, pending: 0, prepared: 0, skipped: 0 }
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid worker runtime receipt.')
  return value as Record<string, unknown>
}
function identifier(value: unknown): string {
  if (typeof value !== 'string' || !uuid.test(value))
    throw new Error('Invalid worker runtime receipt.')
  return value
}

export async function runStripeWorkerRuntime(options: RuntimeOptions): Promise<RuntimeResult> {
  if (typeof window !== 'undefined') throw new Error('Server-only worker runtime.')
  if (!/^acct_[A-Za-z0-9]+$/.test(options.platform) || typeof options.enabled !== 'boolean')
    throw new Error('Invalid worker runtime configuration.')
  if (options.enabled && (typeof options.phases.setup !== 'function' || typeof options.phases.orderPayments !== 'function'))
    throw new Error('Required worker phase adapter is unavailable.')
  if (options.phases.orderRefunds !== null && typeof options.phases.orderRefunds !== 'function')
    throw new Error('Invalid refund phase adapter.')
  const budgetMs = options.budgetMs ?? DEFAULT_BUDGET_MS
  if (!Number.isSafeInteger(budgetMs) || budgetMs < 1 || budgetMs > MAX_BUDGET_MS)
    throw new Error('Invalid worker runtime budget.')
  const clock = options.clock ?? { wall: Date.now, monotonic: () => performance.now() }
  const started = clock.monotonic()
  if (!Number.isFinite(started) || !Number.isFinite(clock.wall()))
    throw new Error('Invalid worker runtime clock.')
  const call = async (action: 'start' | 'finish', token: string | null, value: Record<string, unknown>) => {
    try {
      const response = await options.rpc('marketplace_worker_observability', {
        p_action: action, p_worker: 'stripe_worker', p_platform: options.platform,
        p_token: token, p_value: value,
      })
      if (response.error) throw new Error('RPC rejected.')
      return object(response.data)
    } catch {
      // Do not expose provider errors, SQL errors, lease tokens or credentials.
      throw new Error(`Worker runtime ${action} receipt unavailable.`)
    }
  }
  const start = await call('start', null, { enabled: options.enabled, stage: 'dispatch' })
  const runId = identifier(start.runId)
  if (start.acquired === false && start.status === 'busy')
    return { runId, status: 'busy', skippedDueToLease: true }
  if (start.acquired !== true) throw new Error('Invalid worker runtime acquisition.')
  const token = identifier(start.token)
  const leaseUntil = typeof start.leaseUntil === 'string' ? Date.parse(start.leaseUntil) : NaN
  const received = clock.monotonic()
  const remaining = leaseUntil - clock.wall()
  if (!Number.isFinite(remaining) || !Number.isFinite(received) || received < started)
    throw new Error('Invalid worker runtime lease deadline.')
  // Include acquisition latency; elapsed time is monotonic, absolute expiry is
  // also checked to fail conservatively after clock movement or process pause.
  const deadline = Math.min(started + budgetMs, received + remaining - LEASE_RESERVE_MS)
  let budgetInterrupted = false
  let failed = false
  const errors = new Set<string>()
  const phases = {
    setup: emptyPhase(options.enabled && options.phases.setup ? 'not_started' : 'disabled'),
    orderPayments: emptyPhase(options.enabled && options.phases.orderPayments ? 'not_started' : 'disabled'),
    orderRefunds: emptyPhase(options.enabled && options.phases.orderRefunds ? 'not_started' : 'disabled'),
  }
  const hasBudget = () => {
    const now = clock.monotonic()
    const wall = clock.wall()
    if (!Number.isFinite(now) || !Number.isFinite(wall) || now < received || now >= deadline || wall >= leaseUntil - LEASE_RESERVE_MS) {
      budgetInterrupted = true
      errors.add('budget_interrupted')
      return false
    }
    return true
  }
  for (const name of phaseNames) {
    const phase = options.phases[name]
    if (!options.enabled || !phase) continue
    if (failed || budgetInterrupted || !hasBudget()) break
    const receipt = phases[name]
    let active = true
    let unknown = false
    const assertActive = () => { if (!active) throw new Error('Worker phase is no longer active.') }
    try {
      await phase({
        canStartWork: () => { assertActive(); return !budgetInterrupted && hasBudget() },
        record: (metric, count = 1) => {
          assertActive()
          if (!metricNames.includes(metric) || !Number.isSafeInteger(count) || count < 0 || receipt[metric] + count > MAX_COUNTER)
            throw new Error('Invalid worker metric.')
          receipt[metric] += count
        },
        markOutcomeUnknown: () => { assertActive(); unknown = true; errors.add('outcome_unknown') },
      })
      hasBudget()
      receipt.state = budgetInterrupted ? 'budget_interrupted' : 'completed'
      receipt.countsComplete = !budgetInterrupted && !unknown
    } catch {
      failed = true
      receipt.state = 'failed'
      receipt.countsComplete = false
      errors.add(`${name === 'orderPayments' ? 'order_payments' : name === 'orderRefunds' ? 'order_refunds' : 'setup'}_failed`)
      hasBudget()
    } finally {
      active = false
    }
  }
  const sum = (metric: WorkerMetric) => phaseNames.reduce((total, name) => total + phases[name][metric], 0)
  const processedCount = sum('processed')
  const retryCount = sum('retried')
  const needsAttentionCount = sum('needsAttention')
  const workCount = metricNames.reduce((total, metric) => total + sum(metric), 0)
  const status: FinalStatus = !options.enabled ? 'disabled' : failed ? 'failed' :
    budgetInterrupted || retryCount > 0 || needsAttentionCount > 0 || errors.has('outcome_unknown') ? 'degraded' :
    workCount > 0 ? 'completed' : 'idle'
  const result = { runId, status, skippedDueToLease: false as const, budgetInterrupted,
    processedCount, retryCount, needsAttentionCount, errorCodes: [...errors], phases }
  // Never finish while a phase is still running. Never race a timer against
  // outstanding financial requests and then release a lease prematurely.
  if (!Number.isFinite(clock.wall()) || clock.wall() >= leaseUntil)
    throw new Error('Worker runtime lease expired before completion.')
  const finish = await call('finish', token, {
    status, processedCount, retryCount, needsAttentionCount,
    skippedDueToLease: false, budgetInterrupted, errorCodes: result.errorCodes, phases,
  })
  if (finish.runId !== runId || finish.status !== status || typeof finish.completedAt !== 'string' || !Number.isFinite(Date.parse(finish.completedAt)))
    throw new Error('Invalid worker runtime completion receipt.')
  return result
}
