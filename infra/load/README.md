# Load tests

Results and what they mean: [docs/CAPACITY.md](../../docs/CAPACITY.md). Both tests run on this
computer only. `api.js` refuses any address that isn't local, and the seed refuses any database that
isn't local and named `…_load`, because it **empties** it.

## API (k6)

From the repository root in Git Bash, with Docker running:

```bash
export DATABASE_URL=postgresql://musa:musa_local_only@localhost:5433/musa_load DIRECT_URL=postgresql://musa:musa_local_only@localhost:5433/musa_load

# Once: the database, and a production build
docker compose up -d postgres redis livekit
docker exec musa-postgres-1 psql -U musa -d postgres -c "create database musa_load"
pnpm --filter @musa/api prisma:deploy
pnpm --filter @musa/api build

# Before every run: 150 students and 200 past classes, and fresh rate limits
(cd apps/api && npx tsx scripts/load-seed.ts)
docker exec musa-redis-1 redis-cli -n 6 flushdb
```

In a second terminal, with the same two variables set, start the API the way the server runs it:

```bash
cd apps/api
REDIS_URL=redis://localhost:6379/6 LIVEKIT_URL=ws://localhost:7880 LIVEKIT_API_KEY=devkey LIVEKIT_API_SECRET=musa_local_only_livekit_secret_0123456789 PUSH_PROVIDER=none TRUST_PROXY_HOPS=1 NODE_ENV=development node --max-old-space-size=400 --env-file=.env dist/server.js
```

`TRUST_PROXY_HOPS=1` lets each simulated phone have its own address, so the real rate limits stay on.
`NODE_ENV=development` keeps the local mailbox that the test reads its codes from.

```bash
MSYS_NO_PATHCONV=1 docker run --rm -v "$(cygpath -m "$PWD")/infra/load:/load:ro" -e BASE_URL=http://host.docker.internal:3000 grafana/k6 run --quiet /load/api.js
```

| Setting (`-e NAME=value`)                            | Default |                                            |
| ---------------------------------------------------- | ------- | ------------------------------------------ |
| `STUDENTS`                                           | 150     | No more than the seed makes                |
| `SIGN_IN_SECONDS`, `BROWSE_SECONDS`, `CLASS_SECONDS` | 60 each | Length of each part                        |
| `JOIN_SECONDS`                                       | 20      | Everyone joins within this. `3` for a rush |
| `THINK_SECONDS`                                      | 6       | Time on each screen. `2` for a stress test |

Afterwards: `docker exec musa-postgres-1 psql -U musa -d postgres -c "drop database musa_load"`

## Video (LiveKit)

Against a throwaway server:

```bash
docker network create lkload
docker run -d --name lk-load --network lkload livekit/livekit-server --dev --bind 0.0.0.0
IP=$(docker inspect lk-load -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}')
docker run --rm --network lkload livekit/livekit-cli --url ws://$IP:7880 --api-key devkey --api-secret secret --yes perf load-test --legacy-auth --room load --duration 45s --video-publishers 2 --audio-publishers 5 --subscribers 25 --num-per-second 10
docker rm -f lk-load && docker network rm lkload
```

On one PC this is only clean up to about 25 people watching: the simulated phones use more power than
the server. **For the real test**, run the `livekit-cli` line from a second machine with a fast
connection, with the real server's URL and a key made for the test. On LiveKit Cloud that uses
paid minutes: 150 people for 15 minutes is about 2,300.
