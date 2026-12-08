export function summarize(job) {
  const rs = Object.values(job.runs);
  const count = (s) => rs.filter((r) => r.status === s).length;
  const done = count('done'), running = count('running'), queued = count('queued');
  const took = rs.filter((r) => r.took).map((r) => +r.took);
  return {
    total: rs.length, done, running, queued,
    status: running ? 'running' : queued ? 'queued' : done ? 'done' : 'error',
    elapsed: Math.max(0, ...rs.map((r) => r.elapsed || 0)),
    took: took.length ? Math.max(...took).toFixed(1) : null,
  };
}
