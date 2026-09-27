// Entry for the frozen visual composition; transaction controller remains unchanged.
export {refineSurface} from './refine-frozen-ui.mjs';
import {mountRefine} from './refine-frozen-ui.mjs';
if (typeof document !== 'undefined') mountRefine();
