// Every command, in at once: the command layer (core/command-registry.js) with every module's pack and
// the shared commands brought in before anything runs. Tests, scripts (build-commands.mjs) and the
// site server import this file. The app imports core/command-registry.js instead and brings each
// group in when it is first needed, so a phone's first screen reads only the commands it runs
// (pilot-1 cold-start gate, panel 16 Dec item 3). Both give the same commands, answers and refusals.
import { registerAll } from './command-registry.js';
import { MODULE_PACKS } from './modules.js';
import { sharedCommands } from './shared-commands.js';

export * from './command-registry.js';
registerAll(MODULE_PACKS, sharedCommands);
