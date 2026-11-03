// Test-side entry for dashboard core classic scripts. Tests say which globals they want; ops/ro-stack/dashboard-core-loader.mjs
// (CORE_SCRIPTS) owns file names, load order and dependencies.
export {loadDashboardCore, resolveOrder, CORE_SCRIPTS} from '../../ops/ro-stack/dashboard-core-loader.mjs';
