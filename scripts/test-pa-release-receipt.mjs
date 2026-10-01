import {releaseBuildStep} from './lib/player-scenario/pa-runtime/release-build.mjs';
console.log(JSON.stringify(await releaseBuildStep({final:true})));
