// Writes web/app/api/commands.json and web/app/api/README.md from the command registry
// (core/commands.js), so the machine-readable spec can never drift from the code.
// `node scripts/build-commands.mjs --check` fails if the files are out of date, or if a
// command lacks a schema or an example (run by scripts/check.py).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { listCommands, commandGroups } from '../web/app/core/commands.js';
import { validate } from '../web/app/core/schema.js';

const dir = fileURLToPath(new URL('../web/app/api/', import.meta.url));
const commands = listCommands();
const problems = [];
for (const c of commands) {
  if (c.input?.type !== 'object') problems.push(`${c.name}: no input schema`);
  if (c.output?.type !== 'object') problems.push(`${c.name}: no output schema`);
  if (!c.example?.input) problems.push(`${c.name}: no example`);
  else for (const e of validate(c.input, c.example.input)) problems.push(`${c.name}: example ${e}`);
  if (!c.roles?.length) problems.push(`${c.name}: no roles`);
}

const spec = {
  name: 'Ospeli command layer',
  version: 1,
  description: 'Every action in the Ospeli app is one of these commands. People and agents run the same commands. Synthetic data only in this build.',
  rules: [
    'People decide, Ospeli suggests: an agent may read, and its write commands become proposals that wait for a person.',
    'A proposal is checked before it is queued: the bed, patient, work order or map must exist and be in a state that allows the action, or the call is refused (not-found or conflict). The same call again returns the proposal already waiting (existing: true). One agent may have one open proposal per command for a bed or work order, and at most 20 proposals waiting in all; 20 is an example setting, not a standard.',
    'Say why: send a reason with every write (one short plain sentence, at most 280 characters, for example "Bed has been free longest") and a source saying what produced it ({ kind: rule | model | script | person-forwarded, ruleId, model, version, agentName }). The person deciding sees both on the proposal ("Why: ...", "From: ..."). The reason is checked like any typed text (no personal details, no names) and is never written into the audit trail; the source is. In this release a write without a reason is still queued and the person sees "No reason given"; a later release will refuse it.',
    'Agent access is off by default, for the hospital and for each ward (ospeli_agents_set_access, people only).',
    'Only agents on the site\'s list may call (ospeli_agents_add, people only): each has one role, its wards and an end date of 90 days at most. An agent that is not listed, is past its end date or claims another role is refused. Agents are named, not verified: the browser app has no secret keys; the first version of the site server gives each agent one.',
    'Witness rule: a command, or a step of one, that records a physical fact (a patient arrived or left, a specimen taken or received, stock counted, handed over or received, a clean or a job done) is people only: a person who was there records this. An agent\'s call is refused (forbidden) and nothing is queued. Such commands say so in agentBehaviour (witness) or list the steps in witnessSteps.',
    'Anyone on site can stop every agent at once (ospeli_agents_stop_all); only the operations manager or chief operating officer can switch agents on again.',
    'Agent reads, proposals and refusals made through window.ospeli.run are designed to be recorded in the audit trail with actor type "agent", the agent name and the role it acts for.',
    'In the browser app these rules are kept by the app\'s own code and are not a security boundary. A person\'s change runs only from the app\'s own screens: a script in the page that loads the app\'s modules and runs a command as a person is refused, and the trail records the attempt as a refused call from an unlisted caller, not as a person. A script can still go round the commands (run a command\'s own code, or write to the browser\'s storage), and then the trail would record a person. The first version of the site server (tools/ospeli-server/, run on a site\'s own computer) checks agent keys and records every call made with a key as that agent, never as a person. A person acts at the server\'s own window, or from a phone or laptop connected there with a one-time code (recorded as a person in a role from that device, not as a named person); named sign-in is not built yet.',
    'Nothing leaves the site: commands run on this device or the hospital\'s own server, never through a cloud relay.',
  ],
  howToCall: {
    browser: 'window.ospeli.commands(), window.ospeli.describe(name), await window.ospeli.run(name, input, { agent: "your-agent-name", role: "bed-manager" }). commands({ forAgents: true }) leaves out the people-only commands (agentsMayCall: false). Add dryRun: true to rehearse a call: every check runs and nothing is read, queued or changed. The options are agent, role and dryRun; any other option is refused (invalid-input) and nothing runs.',
    why: 'over the site server: put reason, source (and reasonNotAName, only after a refusal asked) beside input in the request body. In the browser: a fourth argument, await window.ospeli.run(name, input, { agent, role }, { reason, source }). A bad reason or source is refused (invalid-input) and nothing is queued.',
    examples: 'Each command has an example input. The ids in it are examples. Where example.needs is present, the example runs only once that is in place (a map exists, a bed is in the named state, a proposal is waiting); the line names the read that finds a real id. An example with no needs line runs as written on the example hospital.',
    names: 'Command names are ospeli_<module>_<action>. The dotted names used before 12 Nov 2026 still work in this build; each is listed as deprecatedName. The audit trail and the proposal queue always record the new name. Use the new names.',
    lists: 'List reads take a limit and return total and truncated; most take format: "short". Start with the task-shaped reads: ospeli_beds_find_free, ospeli_workorders_list (overdue, locationId) and ospeli_maps_summary.',
    errors: 'A refused call throws an error with .code: invalid-input, unknown-command, forbidden, not-found, conflict or agents-off. agents-off means only that agent access is switched off, for the hospital or for that ward. forbidden covers the rest: a people-only command (a person does it on screen), an agent that is not on the site\'s list or is past its end date, or a role that cannot run the command. A missing input is read as {}; an input that is not a JSON object is invalid-input.',
  },
  commands,
};
const json = `${JSON.stringify(spec, null, 2)}\n`;

const row = (c) => `| \`${c.name}\` | ${c.kind} | ${c.roles.join(', ')} | ${c.witness ? 'people only: a person who was there records this' : !c.agentsMayCall ? 'people only' : c.kind === 'write' ? `yes (agents propose)${c.witnessSteps ? `; people only for ${c.witnessSteps.field} ${c.witnessSteps.values.join(' or ')}: a person who was there records this` : ''}` : 'no'} | ${c.summary} |`;
const md = `# Ospeli command API

Generated from \`core/commands.js\` by \`scripts/build-commands.mjs\`. Do not edit by hand.
The full schemas and examples are in [commands.json](commands.json).

Every action in the app is a named command. The screens call these commands, and so can an agent working for a member of staff.

## Rules for agents
${spec.rules.map((r) => `- ${r}`).join('\n')}

## How to call
- In the browser: \`window.ospeli.commands()\`, \`window.ospeli.describe(name)\`, \`await window.ospeli.run(name, input, { agent, role })\`. The page reads module commands just after it opens: \`commands()\` and \`describe()\` cover every command once \`html[data-commands="all"]\` is set, and before that only the ones already in (\`describe()\` answers null for the rest). \`await window.ospeli.allCommands()\` waits and lists them all. \`commands({ forAgents: true })\` leaves out the people-only commands (\`agentsMayCall: false\`); any other option is refused (\`invalid-input\`). \`run()\` always works: it waits for its command, with the same answer or refusal. Add \`dryRun: true\` to rehearse a call: every check runs and nothing is read, queued or changed. Any other option is refused (\`invalid-input\`) and nothing runs.
- Say why: ${spec.howToCall.why}
- ${spec.howToCall.examples}
- ${spec.howToCall.names}
- ${spec.howToCall.lists}
- ${spec.howToCall.errors} Errors say how to fix the call: a wrong ward, place or map id comes back with the ids you may use.
- Write commands take an optional \`expectedState\`: if the bed changed since you looked, the command is refused with \`conflict\` instead of acting on stale data.
- An agent's write returns \`{ status: "proposed", proposal: { id } }\`. A person accepts or declines it on the bed board (\`ospeli_proposals_accept\`, \`ospeli_proposals_decline\`); the agent reads the outcome with \`ospeli_proposals_list\` (accepted, declined, or expired if the bed changed first).
- More for agents: [/agents.md](../../agents.md) and [/llms.txt](../../llms.txt).

## Commands (${commands.length})
| Command | Kind | Roles | Agents: needs a person | What it does |
|---|---|---|---|---|
${commands.map(row).join('\n')}
`;

// web/app/core/command-index.js: every command outside the core, its group ('*' for the shared
// ones, else its module), kind, roles and the summary's first words. The app names a command from
// it before the command's group is read in (core/command-registry.js).
const byName = new Map(commands.map((c) => [c.name, c]));
const index = `// Written by scripts/build-commands.mjs from the command registry. Do not edit by hand.
// Every command outside the core: [group ('*' shared, else its module), kind, roles, summary's first words].
export const COMMAND_INDEX = {
${commandGroups().map(([name, group]) => { const c = byName.get(name); return `  ${name}: ${JSON.stringify([group, c.kind, c.roles, c.summary.split(/[.:]/)[0]])},`; }).join('\n')}
};
`;

const check = process.argv.includes('--check');
const stale = [['commands.json', json], ['README.md', md], ['../core/command-index.js', index]].filter(([f, text]) => !existsSync(dir + f) || readFileSync(dir + f, 'utf8') !== text);
if (check) {
  for (const [f] of stale) problems.push(`web/app/api/${f} is out of date: run node scripts/build-commands.mjs`);
  for (const p of problems) console.log('FAIL', p);
  console.log(`Checked ${commands.length} commands, ${problems.length} problems`);
  process.exit(problems.length ? 1 : 0);
}
if (problems.length) { for (const p of problems) console.log('FAIL', p); process.exit(1); }
for (const [f, text] of stale) writeFileSync(dir + f, text);
console.log(`Wrote ${stale.length} file(s); ${commands.length} commands`);
