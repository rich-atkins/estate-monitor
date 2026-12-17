# estate-monitor

> **Status: pilot, early build.** The design is settled and the monitoring controller watches two real sites every 15 minutes and opens issues when a fault is confirmed. It can't change code yet, and no fix has been made by this system. [Progress](docs/04-progress.md) says exactly where things stand.

A monitoring and self-healing control plane for a small estate of Vercel-hosted sites, built on **earned autonomy**: the system may only do, for each kind of incident, what its track record has justified. It is a working implementation of the ideas in [Earned Autonomy](https://dev.to/groundedarchitect/earned-autonomy-1pll).

## What it will do

1. **Watch:** uptime, user journeys, scheduled-pipeline heartbeats, errors, TLS and mail DNS.
2. **Tell:** one dashboard, plus notifications.
3. **Fix:** reproduce the fault with a failing test, write a fix, prove it on a clean copy, and open a merge request.

A human always approves production. That is enforced by the bot's permissions on the Git host, not by a prompt.

## The ladder

| Rung | The system may                                              | A human              |
| ---- | ----------------------------------------------------------- | -------------------- |
| 0    | Observe and record                                          | Does everything else |
| 1    | Open an issue with evidence                                 | Triages              |
| 2    | Open a merge request to `dev` with a reproduction and a fix | Merges to `dev`      |
| 3    | Merge to `dev` when every gate passes                       | Approves `main`      |

Every incident class starts at rung 1 or below. Only the owner can promote a class. Demotion is automatic.

## Design in brief

- **Plain code makes the decisions.** The LLM is called only for judgement steps, and what it returns is checked before use.
- **The fix step holds no credentials.** It runs in a throwaway sandbox and hands back a patch.
- **It fails closed.** If policy, state or the kill switch can't be read, it only observes.
- **Real estate config is private.** This repo has the code, schemas and fictional examples.

Read [the brief](docs/01-brief.md), [the architecture and threat model](docs/02-architecture.md) and [the decisions](docs/03-decisions.md).

## Development

Needs Node 22.13 or later and pnpm 12.

```sh
pnpm install
pnpm check   # formatting, lint, types, tests and build
```

| Path                 | What's there                                                                     |
| -------------------- | -------------------------------------------------------------------------------- |
| `apps/controller`    | The scheduled tick: runs checks, keeps state, opens issues                       |
| `packages/core`      | Config schemas, incident rules and rung logic. No I/O, so it tests without mocks |
| `packages/checks`    | Uptime, conversion, heartbeat, TLS and mail DNS checks                           |
| `packages/providers` | Git host interface, with GitLab behind it                                        |
| `db`                 | Database schema and the controller's restricted role                             |
| `examples`           | Fictional site and policy files                                                  |
| `docs`               | Brief, architecture, decisions, progress and [setup](docs/05-setup.md)           |

## Licence

[MIT](LICENSE)
