# WarmRelay

[![Verify WarmRelay](https://github.com/Pavan3030-pr/WarmRelay/actions/workflows/verify.yml/badge.svg)](https://github.com/Pavan3030-pr/WarmRelay/actions/workflows/verify.yml)

Winter relief dispatch for six Delhi collection zones. A coordinator receives donations and reserves stock against shelter requests. Volunteers claim a delivery, pick it up and confirm arrival. The desk can trace each change back to the actor, quantity and time.

**[Try WarmRelay](https://warmrelay.vercel.app/) · [Watch the 2:03 demo](https://warmrelay.vercel.app/demo.html) · [Read the submission](SUBMISSION.md) · [View the case study and demo chapters](REVIEW.md) · [Check the runtime](https://warmrelay.onrender.com/api/v1/health)**

[![Watch the WarmRelay walkthrough showing a coordinator and a volunteer delivering winter supplies](web/public/dispatch.jpg)](https://warmrelay.vercel.app/demo.html)

[Download the MP4](https://warmrelay.vercel.app/WarmRelay-Judging.mp4) · [English captions](WarmRelay-Judging.srt) · [Product screenshots](#product-tour)

## Try the 16-blanket scenario

Vercel serves the landing page independently. The free Render API may need a moment to wake up when you open the desk. Use fictional data only. No signup is required.

1. Open the dispatch desk and choose **Allocation**. Compare high-exposure coverage across three approaches. Approve the 16 units.
2. Choose **Open volunteer board** after approval. Register capacity 20, claim one delivery and confirm pickup and arrival.
3. Switch back to **Coordinator**. Review **Stock** and **Activity**. Return to **Volunteer** and select **Active** to complete the other delivery. You should see 16 delivered and 12 unfilled on the coordinator dashboard.
4. In **Stock**, receive 12 more blankets. Approve the new allocation and complete the last delivery. Check for **28 delivered**, **0 unfilled** and **All requests covered**. **Reset demo** starts the scenario again.

[Review the automated delivery checks](web/rehearsal.spec.js)

Each session has a separate in-memory ledger with a cap of 200 revisions. A transport peer can hold at most 10 desks. Visitors behind a shared reverse proxy can share this quota, so admission pressure may evict another visitor's desk. Idle desks expire after 30 minutes. Automatic refresh keeps an open, visible desk active. A service restart clears the ledgers. The hosted demo checks expiry on requests and shares an hourly regional forecast. Manual forecast refresh is for local and staff deployments.

## What does prioritisation change?

The exposure-first planner prioritises higher risk tiers before lower tiers, with fairness shares within each tier and deadline-weighted scoring. In 10,000 synthetic scenarios it allocated 85.90% of high-exposure demand, compared with 67.48% for arrival order. It achieved the feasible high-exposure upper bound in every scenario. The trade-off is that lower-risk requests may wait and some pickups may travel farther to avoid splitting requests.

| Strategy | High-exposure units allocated out of 6,676,845 | Requests receiving at least one unit | Transfers |
| --- | ---: | ---: | ---: |
| Priority | 5,735,565 | 66,691 | 85,101 |
| Arrival order | 4,505,296 | 60,156 | 86,726 |
| Largest gap | 4,501,543 | 53,292 | 79,858 |

Priority covered more high-exposure units in 4,721 scenarios, tied in 5,279 and covered fewer in none. These are proposed allocations, not completed trips or people helped. The updated policy was verified on the hosted backend at revision `3439bf7`.

Reproduce with `sh check.sh` on Java 21. [InventoryChecks](src/test/java/relay/InventoryChecks.java) uses seed 17, two supply types, six zones and 16 random operations per scenario without live weather. It checks the feasible high-exposure bound, stock conservation, approval retries and release reconciliation. [Benchmark CI evidence](https://github.com/Pavan3030-pr/WarmRelay/actions/runs/50448597658/job/155661339836). Single-centre preference reduced proposed transfers from 93,262 to 85,101 (8.75%) without changing coverage or requests reached. [Optimized benchmark evidence](https://github.com/Pavan3030-pr/WarmRelay/actions/runs/50449083098/job/155662887738). Field validation and global route optimization remain future work.

## Architecture

```mermaid
flowchart TD
  B[React dispatch desk on Vercel] -->|API rewrite| D[Render · Amazon Corretto 21]
  D --> M[Per-session memory]
  D --> P[Java allocation and handoff rules]
  D --> W[Open-Meteo · Delhi]
  subgraph Optional AWS stack
    C[Cognito] --> G[API Gateway]
    G --> L[Java Lambda]
    E[EventBridge] --> L
    L --> T[DynamoDB]
  end
  B -. Staff build .-> G
  L --> P
  L --> W
```

The hosted demo uses the AWS open-source Java distribution. The optional AWS stack is defined and build-tested separately. The Vercel project builds the web directory using web/vercel.json. Only /api/v1/* is forwarded to Render. The Dockerfile builds the Java API only. The original Render homepage redirects to Vercel. For a local rehearsal with both layers, build web with VITE_REHEARSAL=true and run relay.Demo from the repository root without API_ONLY. Render uses manual deployments so only reviewed revisions go live.

## Product tour

[![WarmRelay home and sample delivery](docs/current-home.png)](docs/current-home.png)

| Allocation review | Stock ledger |
| --- | --- |
| [![Compare allocations across shelters](docs/allocation.png)](docs/allocation.png) | [![Review inventory by centre](docs/stock.png)](docs/stock.png) |

The landing page walks through one example without touching the ledger. Inside the desk, counts and charts come from the current operational records. These screenshots use fictional requests from the browser tests.

| Coordinator | Volunteer |
| --- | --- |
| [Review outstanding demand](docs/overview.png) · [Check inventory](docs/stock.png) | [Collect and deliver](docs/field.png) |
| [Inspect zone transfers](docs/network.png) · [Compare allocations](docs/allocation.png) | [Review delivery history](docs/mobile.png) |

[New request](docs/entry.png) keeps an unfinished draft if you close it and reopen it on the same screen. Switching workspaces, changing roles or reloading the page clears the draft. In Dispatch, choose a summary count to inspect stock, unfilled requests, unclaimed jobs or completed deliveries.

The zone diagram is rendered directly from the dashboard records. The optional area map sends the selected zone coordinates to OpenStreetMap when opened. It does not include the request or the volunteer's identity.

## Try the workflow locally

Use a JDK 21 and Node 22.12+ with npm. From the repository root run the following in two terminals.

```sh
sh check.sh && java -cp target/check relay.Local
```

```sh
cd web && npm ci && npm run dev
```

Open http://127.0.0.1:5173 and choose **Open local demo**. The development role selector works with the loopback server only. Data starts empty and resets when the Java process stops. Use synthetic data only. Never expose the demo server or Vite dev server publicly.

1. In **Stock**, receive 12 blankets.
2. Switch to **Shelter**, choose **New request** and request 8 blankets for North Gate.
3. Switch to **Coordinator** and reserve 8 against the new request.
4. Switch to **Volunteer**, register capacity of 10, claim the delivery, pick it up and confirm arrival.
5. Check **Stock** for 4 available and 8 delivered. **Activity** shows the handoffs.

## Coordination and allocation

The Network view plots approximate service-zone centres. These are planning coordinates, not claimed shelter sites. Enter a shelter name, zone, item, quantity, exposure and hours until delivery. Review **Allocation** to see proposed source centres, scores, distances and remaining shortages before accepting. **Dispatch** also allows individual reservations. Releasing an uncollected job makes supplies available for a revised recommendation. No automatic diversion of goods in transit occurs.

Priority combines 30 points for the fraction of a request outstanding, 10/20/30 for reported exposure, 5/12/20/25 for deadline pressure and up to 15 for cold weighted by exposure. Scores are unvalidated planning heuristics. When enough units exist for every request of the same item, each gets a first share capped by its gap and half the equal share rounded down (minimum one). Remaining units go in score order, ties by request sequence. The priority strategy prefers a centre able to fulfil the remaining allocation in one transfer, then distance; comparison strategies use nearest stock. Two comparison strategies skip the fair share and use request sequence or largest gap. The comparison is calculated from the current snapshot. Distance is approximate zone-to-zone straight-line distance summed once per transfer, not road mileage. Volunteers can correct their capacity under **Change capacity**. Both claims and capacity changes check the current load in the same transaction. Split large transfers manually if a smaller vehicle is needed.

A local timer checks every minute. The SAM schedule runs every five minutes when deployed. Both release only unclaimed jobs after one hour. The coordinator sees in-app alerts for shortages, deadlines, cold and approaching expiry, updated on refresh or every minute. No third-party notification provider is required.

[Open-Meteo](https://open-meteo.com/) provides a regional Delhi forecast under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The scheduler requests three daily minimum temperatures hourly. A manual check has a five-minute cooldown. Failed updates keep the last known values with timestamps. Readings older than six hours stop influencing scores. No shelter data leaves the application for this request.

## Consistency model

Every write produces a new candidate state. A conditional DynamoDB transaction succeeds only if the previous revision still matches. A losing writer re-reads the latest state and validates the operation again. One transaction includes the stock movement, outstanding demand, delivery status, audit event and caller-scoped retry receipt. Claiming a job never reserves stock a second time.

- Received = available + reserved + in transit + delivered.
- A shelter cannot reduce demand below committed plus delivered quantities.
- Only the assigned volunteer can confirm pickup and delivery. Release is possible only before pickup.
- Each balance, request, assignment, driver, audit event, forecast and retry receipt is its own DynamoDB item. One conditional revision record guards atomic transactions. A revision-checked cache avoids redundant scans. Cold reads still scan the ledger with pagination and recheck its revision. This pilot is designed for modest traffic. Old single-item databases require migration to a fresh table. No live table has been changed.
- A single approval supports up to 20 transfer lines. Larger plans must be reduced with manual reservations first. This keeps each transaction within 100 writes. The volunteer confirmation is the delivery record. In-transit exceptions require human review.

## API

All paths start with `/api/v1`. Responses are JSON. POST requests use URL-encoded form bodies and an `Idempotency-Key` of 8–80 letters, digits, underscores or hyphens. Reuse the same key and fields to retry the same operation. Every new operation needs a fresh key.

| Method and route | Fields | Access |
| --- | --- | --- |
| GET /health | — | Public liveness |
| GET /dashboard | — | Role-filtered operational data |
| POST /receive | item, quantity, centre | Coordinator |
| POST /request | shelter, item, quantity, centre (zone), risk, hours | Shelter or coordinator |
| POST /resize | id, quantity (new total) | Request owner or coordinator |
| POST /reserve | id (request), quantity, centre | Coordinator |
| POST /approve | id (dashboard plans.token) | Coordinator |
| POST /weather | empty, throttled refresh | Coordinator |
| POST /register | quantity (set or change carrying capacity, at least the current claimed and in-transit load) | Volunteer |
| POST /claim | id (assignment) | Registered volunteer |
| POST /pickup, /deliver | id (assignment) | Assigned volunteer |
| POST /cancel | id (assignment) | Coordinator or assigned volunteer |

Centre values are central (default), north, east, west, south or southwest. Risk ranges from 1 to 3 and hours from 1 to 72. Item values are `blanket` and `jacket`. Quantities are integers from 1 through 10,000. Successful writes return a receipt with command, id and revision. Errors include 400 for invalid input, 401/403 for identity or permission failures, 404 for absent records, 409 for business conflicts, 413 for oversized forms, 503 for temporary unavailability.

## Cloud configuration

The SAM template defines a Java 21 Lambda, HTTP API, Cognito pool with invitation-only accounts, and an on-demand DynamoDB table. The API Gateway authorizer validates access tokens. The function expects a single Cognito group, COORDINATOR, SHELTER or VOLUNTEER. Shelter ownership is per account. The production bundle excludes local identity selection.

Validate with `sam validate --lint --region ap-south-1` and `sam build`. Deployment requires an authorized AWS account and may incur charges. For a deployment use `sam deploy --guided`, invite users, assign each to one group and set VITE_POOL_ID and VITE_CLIENT_ID from stack outputs before building the web app. Serve web/dist over HTTPS with a same-origin reverse proxy forwarding /api/v1/* to the Endpoint output, including Authorization, Idempotency-Key and form bodies. Disable API caching. The table is retained on stack deletion. Hosting, DNS and live cloud verification are separate from building this stack.

## Verification

The rehearsal job builds a separate client with VITE_REHEARSAL enabled. It checks isolated sessions, denied writes, mobile handoff, reset and the 12-versus-0 allocation comparison. On pushes to main it also checks the public link. The rehearsal job also checks eight views with axe-core against WCAG 2.0 and 2.1 A and AA rules. Automated checks cannot establish full accessibility conformance. Staff authentication code loads on demand. The local 12-worker benchmark reports 1,000 serialized dashboard reads. See [test scope](REVIEW.md#test-boundaries).

- `sh check.sh` runs Java concurrency, authorization, isolation, lifecycle and validation checks without downloading dependencies. It also checks inventory conservation across 10,000 reproducible allocation scenarios.
- `mvn verify` checks Lambda payload handling. Set LOCAL_DYNAMO=true with DynamoDB Local listening on port 8000 to include persistence and concurrent claim checks.
- From web, `npm run build` type-checks and bundles the client. After running the Java checks, stop any local servers and run `npm test` with Google Chrome installed for the seven browser scenarios covering dispatch, multi-zone planning, capacity, connection recovery, keyboard navigation, draft recovery and map outages.
- GitHub Actions runs the above on pushes and pull requests. Cloud integration tests use synthetic authorizer claims and DynamoDB Local. Live Cognito sign-in, IAM and AWS latency need a deployed stack.

## Final release evidence

[CI #106](https://github.com/Pavan3030-pr/WarmRelay/actions/runs/50461860893) passed all four jobs and the post-deployment rehearsal: 13 local tests and 10 live tests passed. [CI #107](https://github.com/Pavan3030-pr/WarmRelay/actions/runs/50463024696) also passed. See [security review and residual risks](SECURITY-REVIEW.md). The optional AWS stack is not deployed; no claim of live Cognito or DynamoDB operation is made. The recorded walkthrough predates some later interface and allocation improvements; the live desk and current screenshots show the newer release.

## License

MIT. See [LICENSE](LICENSE).

## Attribution

Built for Winter Hacks (Blanket Run). OpenAI Codex assisted with design, implementation, tests and documentation.


### Security acceptance evidence

CI [run 85](https://github.com/Pavan3030-pr/WarmRelay/actions/runs/50453095951), including the post-deployment rerun, verified eight local browser tests and seven live browser tests, authorization, isolation, recovery, 60,000 randomized operations and 100-contender reservation and claim races. The frontend dependency audit reported zero vulnerabilities. The disposable demo enforces 120 requests per minute per desk; the load-limit test runs only in isolated CI to avoid production disruption. Render and Vercel were verified at commit `5e01b40`. These checks are not a comprehensive vulnerability scan or penetration test. The public demo uses disposable in-memory data and selectable demo roles; operational Cognito/DynamoDB infrastructure has not been deployed. Infrastructure-level DDoS protection and independent security assessment remain outside the verified scope.

### Interface acceptance evidence

[CI run 96](https://github.com/Pavan3030-pr/WarmRelay/actions/runs/50456292495) verifies commit `5d31f14`: all four jobs passed, with 12 local browser tests passing (1 skipped) and 10 live browser tests passing (2 skipped). Local automated axe-core WCAG 2.0/2.1 A/AA checks are included; this is not a manual accessibility certification. Responsive and keyboard checks cover the landing page and role workspaces. The browser suite captures current landing and role screenshots; the captures provide evidence for visual review. The current landing and role screenshots are permanently stored in the repository; other detailed workflow illustrations are historical; the latest verified capture is available in the [CI #97 dispatch-review artifact](https://github.com/Pavan3030-pr/WarmRelay/actions/runs/50456565773/artifacts/17296418411) (temporary GitHub artifact retention). All four jobs in [CI #97](https://github.com/Pavan3030-pr/WarmRelay/actions/runs/50456565773) passed after retrying an external Maven HTTP 429 failure. The [screenshot publishing workflow](https://github.com/Pavan3030-pr/WarmRelay/actions/runs/50457917664) and [CI #100](https://github.com/Pavan3030-pr/WarmRelay/actions/runs/50457917688) passed. Current production captures:

| Coordinator | Shelter | Volunteer (mobile) |
| --- | --- | --- |
| [![Coordinator desk](docs/current-coordinator.png)](docs/current-coordinator.png) | [![Shelter workspace](docs/current-shelter.png)](docs/current-shelter.png) | [![Volunteer board](docs/current-volunteer.png)](docs/current-volunteer.png) |
