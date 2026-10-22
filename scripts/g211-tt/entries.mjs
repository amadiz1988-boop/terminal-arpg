// TT-W entries execute production validation, admission, gate and route code. Only DB/Native are fixtures.
import vm from 'node:vm';
import {createCommandGate} from '../../ops/ro-stack/command-gate.mjs';
import {createCommandAbandon} from '../../ops/ro-stack/command-abandon.mjs';
import {createCommandResultPush} from '../../ops/ro-stack/command-result-push.mjs';
import {createItemActionAdmission, hasClientPath} from '../../ops/ro-stack/item-action-admission.mjs';
import {readRepo, between, loadFunctions} from '../lib/g211-tt/dashboard-slice.mjs';

const source = readRepo('ops/ro-stack/dashboard.mjs');
const HttpError = vm.runInNewContext(between(source, 'class HttpError extends Error {', '\nconst serviceEntryAdmission') + '\nHttpError', {Error});
function abandonEntry({db}) {
  const gate = createCommandGate({mode: 'enforce'}), admission = createItemActionAdmission({HttpError});
  const push = createCommandResultPush({sql: db.sql, broker: {publish() {}, clearWake() {}}});
  const abandonOwnershipCommand = createCommandAbandon({sql: db.sql, push, HttpError, clock: () => 42});
  const {queueOwnershipCommand} = loadFunctions(source, ['queueOwnershipCommand'], {
    farmOperations: {assertCurrent() {}}, abandonOwnershipCommand, HttpError,
  });
  // Authenticated request is the fixture boundary; run the actual ownership route, including its character-id check.
  const routeSource = between(source, '    const ownershipCommandsMatch = url.pathname.match(', '\n    const ownershipCommandMatch =');
  return {
    async submit({account, method, path, body, resend}) {
      try {
        const reply = await gate.dispatch({method, path, body}, () => admission(account, body, async (_account, input) => {
          const route = vm.runInNewContext(`(async () => {${routeSource}})`, {
            url: {pathname: path}, request: {method}, response: {}, account: _account,
            requestBody: async () => input, queueOwnershipCommand, hasClientPath, HttpError,
            json: (_response, status, data) => ({status, data}),
          });
          return route();
        }, path, {resend}));
        return {status: reply.status, data: reply.data?.command ?? reply.body};
      } catch (error) {
        return {status: error.statusCode, data: {code: error.publicCode || error.message}, mark: error.admission};
      }
    },
  };
}
export function entryFactoryFor(row) {
  return row.id === 'command.abandon' && row.protocol === 'abandon' && row.entry?.gate === true ? abandonEntry : null;
}
