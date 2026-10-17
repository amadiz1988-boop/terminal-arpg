import {admin} from './scenario.mjs';
const r=await admin((process.argv[2]??'http://127.0.0.1:8788').replace(/\/$/,''),'/api/admin/test-fixture/command/00000000-0000-4000-8000-000000000000?fixtureRole=TEST_ACCOUNT_2000208_150146');
console.log(JSON.stringify({http:r.http,error:r.error??null}));
