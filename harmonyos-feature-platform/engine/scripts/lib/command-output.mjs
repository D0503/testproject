// Sequence reflects the order chunks reach the parent process, including partial lines.
export function createCommandOutput() {
  let stdout = '';
  let stderr = '';
  const outputEvents = [];
  return {
    record(stream, text) {
      if (!text) return;
      if (stream === 'stdout') stdout += text;
      else if (stream === 'stderr') stderr += text;
      outputEvents.push({sequence: outputEvents.length + 1, receivedAt: new Date().toISOString(), stream, text});
    },
    snapshot() {
      return {stdout, stderr, outputEvents: outputEvents.map(event => ({...event}))};
    },
  };
}

export function formatCommandEvidence(result) {
  const sections = [`$ ${result.command}`];
  sections.push(`exitCode=${result.exitCode ?? 'unknown'}; timedOut=${result.timedOut === true}; signal=${result.signal || 'none'}`);
  if (result.diagnostics) sections.push(`diagnostics=${JSON.stringify(result.diagnostics)}`);
  if (result.outputEvents?.length) {
    sections.push('Output chunks in parent receipt order (timestamps are receipt times):');
    for (const event of result.outputEvents)
      sections.push(`[${event.receivedAt}] #${event.sequence} ${event.stream}\n${event.text}`);
  } else {
    // Older results and injected runners have no chronology; do not imply an order.
    sections.push('Output grouped by stream; chronological order unavailable.');
    if (result.stdout) sections.push(`[stdout]\n${result.stdout}`);
    if (result.stderr) sections.push(`[stderr]\n${result.stderr}`);
  }
  return sections.join('\n');
}
