# Security acceptance evidence

Reviewed 19 December 2026. Verified application revision: 3439bf707285cd94d24370605c2921cd0aaadfdc.

## Evidence
- CI [106](https://github.com/Pavan3030-pr/WarmRelay/actions/runs/50461860893): API, web, stack and rehearsal passed.
- Render deployment dep-dcj3fkugekts738l3hs0 live; Vercel dpl_83gXRkE76Zz81X9uaZfn1uHKLdi2 ready at matching revision.
- Post-deployment rehearsal job 155705289725: 13 local passed, 1 skipped; 10 live passed, 3 skipped. Local admission spoofing regression passed; deliberately not exercised against shared production sessions.
- npm installation audit reported zero known vulnerabilities at test time; this is not a comprehensive dependency or source audit.

## Scoped source review
Demo.java: random session keys, bounded desks, request body limit, per-desk request quota, role selection limited to disposable demo data, no-store and browser security headers. Removed reliance on unauthenticated forwarding headers. Shared reverse proxies now share admission quota; availability and fair eviction under real multi-user load remain limitations.
Api.java: access-token claim and single-group checks, role-scoped dashboard, strict form field allowlist, duplicate field rejection, record ID validation, scheduled expiry restriction.
Cloud.java: relies on API Gateway JWT validation, conditional revision writes and consistent snapshot reads, generic runtime error responses. Cloud identity, invocation permissions and persistence need live AWS acceptance in Phase 6.

## Scope and residual risk
Dedicated repository-wide scanner unavailable and explicitly deferred. This is a targeted manual source review, not a complete repository-wide audit or penetration test. Demo state is temporary and role selection is intentionally not production authentication. Shared-proxy quotas, external Maven availability, and live AWS security remain limitations. No AWS resources created by this review.
