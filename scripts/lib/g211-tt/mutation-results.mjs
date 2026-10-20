// G8L-211 TT-W: structured node:test failure evidence, never a search of the console transcript.
export default async function* reporter(source) {
  for await (const { type, data } of source) {
    if (type === 'test:fail' && !data.todo && !data.skip && data.details?.error?.failureType === 'testCodeFailure') {
      const messages = [];
      for (let error = data.details.error; error; error = error.cause) {
        if (error.message) messages.push(error.message);
      }
      yield `${JSON.stringify({ type: 'failure', name: data.name, file: data.file, line: data.line, message: messages.join('\n') })}\n`;
    }
    if (type === 'test:summary') yield `${JSON.stringify({ type: 'summary', success: data.success, counts: data.counts })}\n`;
  }
}

export function mutationResult(result, expected) {
  const records = [];
  let malformed = false;
  for (const line of String(result.stdout ?? '').split('\n').filter(Boolean)) {
    try { records.push(JSON.parse(line)); } catch { malformed = true; }
  }
  const failures = records.filter(record => record.type === 'failure');
  const summary = records.findLast(record => record.type === 'summary');
  const matched = failures.filter(failure => expected && (failure.name.includes(expected) || failure.message.includes(expected)));
  const complete = !malformed && !result.error && !result.signal && Number.isInteger(result.status) && summary;
  return {
    killed: Boolean(complete && result.status !== 0 && summary.success === false && summary.counts?.failed > 0 && matched.length),
    green: Boolean(complete && result.status === 0 && summary.success === true && summary.counts?.failed === 0),
    failed: failures.map(failure => failure.name),
    matched: matched.map(failure => ({ name: failure.name, file: failure.file, line: failure.line, message: failure.message })),
    failures, expected,
    note: complete ? (matched.length ? undefined : 'no matching non-TODO failed test') : 'incomplete test run or invalid reporter output',
  };
}
