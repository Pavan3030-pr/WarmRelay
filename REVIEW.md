# Winter Hacks • WarmRelay demo guide

[Watch the walkthrough](https://warmrelay.vercel.app/demo.html) · [Open the demo](https://warmrelay.vercel.app/) · [Event brief and judging criteria](https://www.wemakedevs.org/aws/winter) · [Verification runs](https://github.com/Pavan3030-pr/WarmRelay/actions)

## One decision to demonstrate

A winter relief coordinator has 16 blankets for two shelters requesting 28 in total. River House asked first for 16. Night Haven needs 12 in three hours and reports high exposure. First-come-first-served and largest-gap-first both send all 16 to River House. Priority assigns 12 to Night Haven and 4 to River House. The total shortage stays at 12. The benefit in this fictional case is who gets served before the deadline. No claim is made about actual people reached or field outcomes.

| What judges assess | What to show | What still needs evidence |
| --- | --- | --- |
| Idea and impact | Start with the shortfall and the later, urgent request. | A shelter partner should validate the exposure categories and score weights. |
| Built with AWS | Show the Amazon Corretto Docker runtime and the health result. Show SAM validation and the DynamoDB Local race test in CI. | Render hosts the demo. The cloud template has no live deployment here. |
| Design and usability | Filter demand, inspect a zone and switch to the mobile volunteer view. | Run a first-time usability session with a coordinator and a volunteer. |
| Execution | Approve once, claim a job, record pickup and confirm arrival. Reconcile stock and the activity log. | Verify real routes separately. The zone diagram uses approximate locations. |
| Recorded demo | Follow the same allocation from the desk to the volunteer view. | The walkthrough uses fictional requests and simulated roles. |

## Comparison with previous winners

The [organiser’s First Commit recap](https://www.wemakedevs.org/blogs/first-commit-hackathon-recap-and-whats-next) describes two useful patterns. Beacon Night Shift previews a proposed fix before approval. WarmRelay previews transfer quantities, distances and alternative outcomes before reserving stock. CampusEvac gives two participants different views of the same drill. WarmRelay gives a coordinator the whole ledger and a volunteer a focused handoff. The public rehearsal lets one visitor play both roles. It does not demonstrate two independently authenticated users.

## Demo chapters · 2 minutes 3 seconds

- **0:00** Two shelters need 28 blankets. Only 16 are available.
- **0:20** Compare how three allocation rules handle the urgent request.
- **0:47** Inspect collection zones and approve the transfers.
- **0:59** Claim, pick up and deliver four blankets to River House in the mobile view.
- **1:11** Check delivered and reserved quantities against the activity log.
- **1:17** Verify Amazon Corretto 21 and review the DynamoDB Local claim test.
- **1:33** Finish the second delivery. River House still needs 12 blankets.
- **1:39** Receive a new donation of 12 and complete the third handoff.
- **1:45** Verify all 28 blankets arrived and no orders remain open.
- **1:50** Compare high-exposure coverage and transfer counts over 1,000 simulated scenarios.
- **1:59** Open the demo or inspect the source.

## Current allocation benchmark

The recorded walkthrough contains the earlier 1,000-scenario benchmark. The current source was tested over 10,000 seeded scenarios: 5,735,565 of 6,676,845 high-exposure units allocated (85.90%), with zero scenarios below arrival order on that metric. Single-centre preference reduced proposed transfers from 93,262 to 85,101 without reducing coverage. See [CI evidence](https://github.com/Pavan3030-pr/WarmRelay/actions/runs/50449083098). These are synthetic allocations, not observed field outcomes. Lower-risk requests may wait during shortages.

## Test boundaries

The 12-worker dashboard test measures Java service logic and JSON serialization on a single seeded desk. It excludes network time, browser rendering, cold starts and cloud storage. For a reproducible run use the command in the README and inspect the CI log for median and 95th-percentile times. The browser suite checks the live origin separately and never load-tests the free service.

The demo uses disposable browser session keys and bounded memory. Anyone can start a fresh demo. The role switch simulates a workflow and is unsuitable for real beneficiary data. Staff authentication is tested with synthetic gateway events. A production launch would require a live identity provider, field privacy review, durable infrastructure, monitoring, and a load test against that deployment.
