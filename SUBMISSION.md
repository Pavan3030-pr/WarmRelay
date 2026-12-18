# WarmRelay · Winter Hacks

[Try the demo](https://warmrelay.vercel.app/) · [Source](https://github.com/Pavan3030-pr/WarmRelay) · [Runtime](https://warmrelay.onrender.com/api/v1/health)

## The problem

A Delhi winter relief coordinator has 16 blankets. River House asks first for 16. Night Haven then reports high exposure and needs 12 within three hours. Sending everything to the first shelter leaves the more urgent request empty.

## The build

WarmRelay compares three allocation strategies before anyone moves stock. In this fictional scenario, it suggests 12 blankets for Night Haven and four for River House. Both first-come-first-served and largest-gap-first would give Night Haven zero. Twelve units still need sourcing. The desk shows that shortage alongside the proposed transfers.

The coordinator can approve the plan or reserve supplies manually. Volunteers claim only what they can carry, record pickup and confirm delivery. The ledger tracks each handoff. Releasing an uncollected assignment returns stock for a revised plan. The scoring rule considers exposure, deadlines, unmet demand and available Delhi weather forecasts. The weights are planning assumptions and require field validation.

In the demo, a second donation of 12 blankets closes the gap. After three deliveries, Night Haven has 12 and River House has 16. The browser test checks each handoff against the backend and confirms that no stock is left in transit.

Across 1,000 synthetic scenarios, priority allocated 80.0% of high-exposure demand against 69.1% for arrival order, at the cost of more transfers. In 124 scenarios arrival order covered more high-exposure units. WarmRelay flags such tradeoffs before approval and lets the coordinator reserve manually. These figures measure planned allocation, not field outcomes.

## Where AWS fits

Amazon Corretto 21 runs the Java service on Render. AWS SAM defines the separate Lambda, API Gateway, Cognito and DynamoDB deployment. Automated tests exercise the AWS SDK against DynamoDB Local, including 100 drivers racing to claim one assignment. The public React demo on Vercel uses temporary practice sessions and simulated roles. No real shelter records or live AWS cloud deployment are used.

## Credits

OpenAI ChatGPT and Codex assisted with design, code, testing, documentation and demo preparation. HeyGen’s Aman voice provides the Indian English narration. The project uses React and Vite (MIT), AWS Amplify, AWS SDK for Java and SAM CLI (Apache 2.0), and Amazon Corretto (GPLv2 with Classpath Exception). The regional forecast comes from [Open-Meteo](https://open-meteo.com/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Optional street maps credit [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under ODbL. All shelter names and request quantities in the example are fictional.
