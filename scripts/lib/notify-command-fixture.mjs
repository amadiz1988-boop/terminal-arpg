import {stages} from '../run-notify-suite.mjs';

// Follow the real package entry; a disconnected runner must not supply phantom coverage.
export function expandNotifyCommand(command) {
  return command.replace(/(^| && )node scripts\/run-notify-suite\.mjs(?= && |$)/,
    (_match, prefix) => prefix + stages.map(args => args.join(' ')).join(' && '));
}
