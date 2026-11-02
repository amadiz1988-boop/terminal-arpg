import {writeSync} from 'node:fs';
import {basename} from 'node:path';

export function armResourceDeadline({file = process.argv[1], timeout = 120000} = {}) {
  if (!Number.isSafeInteger(timeout) || timeout <= 0) throw new Error('resource deadline must be a positive integer');
  // Unref keeps clean files free to exit naturally. This is a failure deadline,
  // not --test-force-exit: a finished test with a leaked listener must stay red.
  return setTimeout(() => {
    writeSync(2, `[test-timeout] file=${file} timeout=${timeout}ms activeResources=${JSON.stringify(process.getActiveResourcesInfo())}\n`);
    process.exit(1);
  }, timeout).unref();
}

// --import is inherited by isolated test files. Never time the parent runner's
// aggregate duration (hundreds of files can legitimately exceed one file budget).
if (process.env.NODE_TEST_CONTEXT === 'child-v8' ||
    (process.argv[1] && basename(process.argv[1]).startsWith('test-') && !process.execArgv.includes('--test'))) {
  const option = process.execArgv.find(arg => arg.startsWith('--test-timeout='));
  armResourceDeadline({timeout: option ? Number(option.split('=')[1]) : 120000});
}
