# Join website

Only for joining a class from a browser: code or link, sign-in, asking for approval, the camera check and the
class room ([ADR-011](../../docs/decisions/ADR-011-join-website-and-links.md)). The API makes every access decision.

```
src/app       The one page, its styles (Musa Platinum tokens, as in the app) and the 404
src/views     What the page shows: join-app.tsx decides which
src/room      The class room without React: connection, chat, who is on the stage, host controls
src/lib       API client, codes, names, phone numbers, UK times. contract.ts is generated
scripts       finish-export (security policy, app-link files), serve-export (stands in for Caddy)
app-links.json  Which apps may open class links (docs/ENVIRONMENT.md §4.1)
```

`pnpm dev` runs on http://localhost:3100 and passes `/api` to the local API (`API_ORIGIN` to change it). After an API
change, run `pnpm generate`; CI fails if the types are out of date.

The room follows the same rules as the app's (`apps/mobile/lib/features/meetings/room`): who is shown large, chat
format, waiting and rejoining. Change both together.

## Checks

```powershell
pnpm lint; pnpm typecheck; pnpm test
```

Browser tests run on the built files, with a stand-in API and a **real** local LiveKit room
(`docker compose up -d livekit`). They use your own Chrome and its fake camera:

```powershell
$env:LIVEKIT_HOSTS = "http://localhost:7880 ws://localhost:7880"; pnpm build; pnpm test:e2e
```
