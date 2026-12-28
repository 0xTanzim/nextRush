# NextRush Agent Skills

Consumer-first Agent Skills for building applications with [NextRush](https://github.com/0xTanzim/nextRush): REST APIs, SaaS backends, auth, CRUD, uploads, realtime streams, and edge, serverless, or Next.js deployments.

## Skills

| Skill | Purpose | Hosted | Local Entry |
|---|---|---|---|
| **nextrush** (hub) | Track picker, standalone Bun API, blueprint, Top-10 mistakes, deploy targets, recipes | [nextrush.dev/llms.txt](https://nextrush.dev/llms.txt) | [SKILL.md](SKILL.md) |
| **nextrush-functional** | Pure Functional API (`createApp`, `createRouter`, `validate`, `ctx.sse`) | [nextrush.dev/skills/nextrush-functional](https://nextrush.dev/skills/nextrush-functional) | [SKILL.md](https://nextrush.dev/.well-known/agent-skills/nextrush-functional/SKILL.md) |
| **nextrush-class** | Pure Class-Based API (`@Module`, `@Controller`, `@Service`, explicit DI) | [nextrush.dev/skills/nextrush-class](https://nextrush.dev/skills/nextrush-class) | [SKILL.md](https://nextrush.dev/.well-known/agent-skills/nextrush-class/SKILL.md) |

## Install

```bash
# Hub skill (includes shared app-building recipes)
npx skills add 0xTanzim/nextrush --skill nextrush

# Pick one track skill for your app
npx skills add 0xTanzim/nextrush --skill nextrush-functional
npx skills add 0xTanzim/nextrush --skill nextrush-class
```

Cloud AI agents can install a single skill folder independently: each skill links to hosted `nextrush.dev` URLs and works without shell access.

## Directory Layout

```text
skills/
├── nextrush/               # Hub skill
│   ├── AGENTS.md           # Standing orders
│   ├── SKILL.md            # Hub entry, Bun quick start, recipes index
│   ├── README.md           # This file
│   └── references/         # On-demand app-building recipes
├── nextrush-functional/    # Pure Functional track skill
│   ├── AGENTS.md
│   └── SKILL.md
└── nextrush-class/         # Pure Class-Based track skill
    ├── AGENTS.md
    └── SKILL.md
```

## Feeds and Docs

- LLM index: [https://nextrush.dev/llms.txt](https://nextrush.dev/llms.txt)
- Functional LLM feed: [https://nextrush.dev/llms-functional.txt](https://nextrush.dev/llms-functional.txt)
- Class-Based LLM feed: [https://nextrush.dev/llms-class.txt](https://nextrush.dev/llms-class.txt)
- Error catalog: [https://nextrush.dev/errors.json](https://nextrush.dev/errors.json)
- Error docs: [https://nextrush.dev/docs/errors](https://nextrush.dev/docs/errors)

## License

MIT
