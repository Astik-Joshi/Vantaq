module.exports.registerJobHandlers = register => {
  register('process-probe', async job => {
    const response = await fetch(`${process.env.PROCESS_HANDLER_URL}/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jobId: job.id }),
    })
    if (!response.ok) throw new Error(`Process test handler returned ${response.status}`)
    return response.json()
  })
}
