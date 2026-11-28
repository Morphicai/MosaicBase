# Design

## Context

`ForgeProvider` currently implements Gitea preparation by path and treats existing names as success. `CodeSource` holds both host connections and release addresses. The existing Coolify driver injects an SSH private key and deduplicates it by application and environment description. The Gitea probe has already validated lookup by ID, reads by commit, and read-only SSH access.

## Goals / Non-Goals

**Goals:** Add a provider contract and implement it for Gitea and GitLab; manage instance scopes, repositories, and per-target pull grants in Core; reuse existing release and Admin surfaces.

**Non-Goals:** Template rendering, repository initialization beyond optional README, Git writes by Agents, vendor account provisioning, OAuth onboarding, webhooks, repository deletion, and commit-pinned builds.

## Decisions

- Keep the TypeScript package server side and free of persistence and Nest dependencies. It accepts a host, credential resolver, and injected fetch. Enforce bounded requests, reject redirects, and map vendor payloads to stable values and safe errors. Core owns who can access a connection. The adapter never receives permission to infer that a same-name repository is owned by the caller.
- Resolve namespaces by supplier ID. Gitea converts the ID to the current organization path before path-based requests; GitLab addresses project and namespace IDs. Require an exact configured namespace match both when discovering and on later actions; exclude shared projects and implicit descendants. A canonical provider base URL distinguishes instances and a stable instance key allows multiple scoped credentials for one instance. Persist remote IDs as strings. A super administrator configures connection hosts, explicit namespaces, and assigned operators. Ordinary operators must have both the existing deployment permission and a connection assignment.
- Use portable entities for connections, managed repositories, pull grants, key versions, and write receipts. Allocate a grant per repository and target; persist remote project and key identities separately. Use short local transactions for reservations and updates. HTTP calls run outside database transactions. An ambiguous create result stays pending review; it cannot be adopted by matching a path. Key installation can reconcile against the exact generated public key and recheck read-only mode, rather than matching the display title. Store secrets using `SecretsService` under separate references per generation.
- The managed release source references the repository; at dispatch Core verifies an appropriate grant for the chosen target. The deploy adapter receives the clone address and repository key only. Provider registration can be recorded separately from a verified target pull; a controlled first deployment may supply that evidence. Fetching a manifest by SHA is independent of the deployment driver's branch behavior.
- Preserve remote repositories on unbind; refuse when references or live/unconfirmed grants exist. A disabled connection blocks normal work but explicit cleanup may still run where current permissions allow. An unavailable supplier never implies successful revocation.
- Initial authorization and revoke do not depend on Coolify rotation. Rotation requires proof that the existing supplier application uses the new key before deleting the old one; expose it only when that path has been implemented and verified.

## Risks / Trade-offs

- A successful identity check does not establish write permissions; distinguish namespace discovery, operations allowed by Mosaic, and verified supplier outcomes.
- External operations do not share the database transaction. The operation receipt and grant state must survive crashes; no blind retry of non-idempotent operations. Never commit raw provider payloads, credentials, or headers to logs.
- Real GitLab verification and Coolify verification are separate gates. Their absence does not change adapter or Core contract requirements; fixture results are not live acceptance.
