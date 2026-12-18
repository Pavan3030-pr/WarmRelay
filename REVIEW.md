# Winter Hacks • WarmRelay field rehearsal

[Open the demo](https://warmrelay.onrender.com/) · [Event brief and judging criteria](https://www.wemakedevs.org/aws/winter) · [Verification runs](https://github.com/Pavan3030-pr/WarmRelay/actions)

## One decision to demonstrate

A winter relief coordinator has 16 blankets for two shelters requesting 28 in total. River House asked first for 16. Night Haven needs 12 in three hours and reports high exposure. First-come-first-served and largest-gap-first both send all 16 to River House. Priority assigns 12 to Night Haven and 4 to River House. The total shortage stays at 12. The benefit in this fictional case is who gets served before the deadline. No claim is made about actual people reached or field outcomes.

| What judges assess | What to show | What still needs evidence |
| --- | --- | --- |
| Idea and impact | Start with the shortfall and the later, urgent request. | A shelter partner should validate the exposure categories and score weights. |
| Built with AWS | Show the Amazon Corretto Docker runtime and the health result. Show SAM validation and the DynamoDB Local race test in CI. | Render hosts the demo. The cloud template has no live deployment here. |
| Design and usability | Filter demand, inspect a zone and switch to the mobile volunteer view. | Run a first-time usability session with a coordinator and a volunteer. |
| Execution | Approve once, claim a job, record pickup and confirm arrival. Reconcile stock and the activity log. | Verify real routes separately. The zone diagram uses approximate locations. |
| Recorded demo | Use one uninterrupted journey with the comparison visible. | Record and submit the video with the repository and write-up. |

## Comparison with previous winners

The [organiser’s First Commit recap](https://www.wemakedevs.org/blogs/first-commit-hackathon-recap-and-whats-next) describes two useful patterns. Beacon Night Shift previews a proposed fix before approval. WarmRelay previews transfer quantities, distances and alternative outcomes before reserving stock. CampusEvac gives two participants different views of the same drill. WarmRelay gives a coordinator the whole ledger and a volunteer a focused handoff. The public rehearsal lets one visitor play both roles. It does not demonstrate two independently authenticated users.

## Recording plan · 2 minutes 35 seconds

- **0:00–0:20** Show 16 available for 28 needed. Name the two shelters and the three-hour deadline.
- **0:20–0:55** Open Allocation. Show the high-exposure comparison and the unmet quantities. Explain why the coordinator can override the recommendation.
- **0:55–1:15** Open Network, select Saket and inspect the proposed source. Return to Allocation and approve.
- **1:15–1:55** Switch to Volunteer, register capacity 20, claim one job, pick up and confirm delivery.
- **1:55–2:15** Return to Coordinator. Show Stock and Activity. The undelivered units remain visible.
- **2:15–2:35** Show the Corretto runtime, the local DynamoDB contention test and the SAM architecture. End with the remaining shortage and the next donation needed.

## Test boundaries

The 12-worker dashboard test measures Java service logic and JSON serialization on a single seeded desk. It excludes network time, browser rendering, cold starts and cloud storage. For a reproducible run use the command in the README and inspect the CI log for median and 95th-percentile times. The browser suite checks the live origin separately and never load-tests the free service.

The demo uses disposable browser session keys and bounded memory. Anyone can start a fresh demo. The role switch simulates a workflow and is unsuitable for real beneficiary data. Staff authentication is tested with synthetic gateway events. A production launch would require a live identity provider, field privacy review, durable infrastructure, monitoring, and a load test against that deployment.
