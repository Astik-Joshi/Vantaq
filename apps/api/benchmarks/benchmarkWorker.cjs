module.exports.registerJobHandlers = register => {
  register('benchmark-job', async job => {
    const response = await fetch(`${process.env.BENCHMARK_CONTROL_URL}/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jobId: job.id, payload: job.payload }),
    })
    if (!response.ok) throw new Error(`Benchmark control returned ${response.status}`)
    const plan = await response.json()
    await new Promise(resolve => setTimeout(resolve, plan.workMs))
    await fetch(`${process.env.BENCHMARK_CONTROL_URL}/finish`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jobId: job.id, outcome: plan.fail ? 'failed' : 'completed' }),
    })
    if (plan.fail) throw new Error('Configured benchmark retry')
    return { benchmark: true, jobId: job.id }
  })
}
