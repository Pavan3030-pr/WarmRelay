# WarmRelay

[![Verify WarmRelay](https://github.com/Pavan3030-pr/WarmRelay/actions/workflows/verify.yml/badge.svg)](https://github.com/Pavan3030-pr/WarmRelay/actions/workflows/verify.yml)

Winter relief dispatch for a single collection centre. A coordinator receives donations and reserves stock against shelter requests. Volunteers claim a delivery, pick it up and confirm arrival. The desk can trace each change back to the actor, quantity and time.

## Try the workflow locally

Use a JDK 21 and Node 22.12+ with npm. From the repository root run the following in two terminals.

```sh
sh check.sh && java -cp target/check relay.Local
```

```sh
cd web && npm install && npm run dev
```

Open http://127.0.0.1:5173. The development role selector works with the loopback server only. Data starts empty and resets when the Java process stops. Use synthetic data only. Never expose the demo server or Vite dev server publicly.

1. In **Stock**, receive 12 blankets.
2. Switch to **Shelter** and request 8 blankets for North Gate.
3. Switch to **Coordinator** and reserve 8 against the new request.
4. Switch to **Volunteer**, register capacity of 10, claim the delivery, pick it up and confirm arrival.
5. Check **Stock** for 4 available and 8 delivered. **Activity** shows the handoffs.

## Consistency model

Every write produces a new candidate state. A conditional DynamoDB PutItem succeeds only if the previous revision still matches. A losing writer re-reads the latest state and validates the operation again. One write includes the stock movement, outstanding demand, delivery status, audit event and caller-scoped retry receipt. Claiming a job never reserves stock a second time.

- Received = available + reserved + in transit + delivered.
- A shelter cannot reduce demand below committed plus delivered quantities.
- Only the assigned volunteer can confirm pickup and delivery. Release is possible only before pickup.
- The pilot uses a single DynamoDB item per deployment. Writes are rejected at 380,000 serialized bytes. This bounds the demo but limits throughput and history. Before wider use, split receipts and history into separate records with transactional updates and pagination.
- In-transit exceptions require manual reconciliation. Allocation is currently manual. Weather scoring, route recommendations and automated expiration are outside this build.

## API

All paths start with `/api/v1`. Responses are JSON. POST requests use URL-encoded form bodies and an `Idempotency-Key` of 8–80 letters, digits, underscores or hyphens. Reuse the same key and fields to retry the same operation. Every new operation needs a fresh key.

| Method and route | Fields | Access |
| --- | --- | --- |
| GET /health | — | Public liveness |
| GET /dashboard | — | Role-filtered operational data |
| POST /receive | item, quantity | Coordinator |
| POST /request | shelter, item, quantity | Shelter or coordinator |
| POST /resize | id, quantity (new total) | Request owner or coordinator |
| POST /reserve | id (request), quantity | Coordinator |
| POST /register | quantity (carrying capacity) | Volunteer |
| POST /claim | id (assignment) | Registered volunteer |
| POST /pickup, /deliver | id (assignment) | Assigned volunteer |
| POST /cancel | id (assignment) | Coordinator or assigned volunteer |

Item values are `blanket` and `jacket`. Quantities are integers from 1 through 10,000. Successful writes return a receipt with command, id and revision. Errors include 400 for invalid input, 401/403 for identity or permission failures, 404 for absent records, 409 for business conflicts, 413 for oversized forms, 503 for temporary unavailability and 507 for the pilot storage limit.

## Cloud configuration

The SAM template defines a Java 21 Lambda, HTTP API, Cognito pool with invitation-only accounts, and an on-demand DynamoDB table. The API Gateway authorizer validates access tokens. The function expects a single Cognito group, COORDINATOR, SHELTER or VOLUNTEER. Shelter ownership is per account. The production bundle excludes local identity selection.

Validate with `sam validate --lint --region ap-south-1` and `sam build`. Deployment requires an authorized AWS account and may incur charges. For a deployment use `sam deploy --guided`, invite users, assign each to one group and set VITE_POOL_ID and VITE_CLIENT_ID from stack outputs before building the web app. Serve web/dist over HTTPS with a same-origin reverse proxy forwarding /api/v1/* to the Endpoint output, including Authorization, Idempotency-Key and form bodies. Disable API caching. The table is retained on stack deletion. Hosting, DNS and live cloud verification are separate from building this stack.

## Verification

- `sh check.sh` runs Java concurrency, authorization, isolation, lifecycle and validation checks without downloading dependencies.
- `mvn verify` checks Lambda payload handling. Set LOCAL_DYNAMO=true with DynamoDB Local listening on port 8000 to include persistence and concurrent claim checks.
- From web, `npm run build` type-checks and bundles the client. After running the Java checks, stop any local servers and run `npx playwright install chromium --only-shell && npm test` for the desktop-to-mobile browser journey.
- GitHub Actions runs the above on pushes and pull requests. Cloud integration tests use synthetic authorizer claims and DynamoDB Local. Live Cognito sign-in, IAM and AWS latency need a deployed stack.

## Attribution

Built for Winter Hacks (Blanket Run). OpenAI Codex assisted with design, implementation, tests and documentation.
