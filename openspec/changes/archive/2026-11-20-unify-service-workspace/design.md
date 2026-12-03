## Context

The catalog already groups declaration-owned route records under the owning service. Health, declarations, events and MF are separate source models.

## Goals / Non-Goals

Join operational views by identity and keep the list compact. Reuse Core APIs; do not combine its runtime, route, capability, or deployment state.

## Decisions

- Show a single application row with separate availability/health, a route summary and contextual actions. A side panel shows source, routes, authorization, manifest/install, events and published MF.
- The add dialog discovers by URL and offers advanced manual registration. Follow discovery to the existing or newly returned application. Approve the declaration before bringing its proposed routes online.
- Manual edits use the service form. A declaration's settings preserve the provider-owned name and routes; operators change the sources and requested grants through the declaration APIs. Deployment-owned origins remain controlled by deployment.
- Availability means Mosaic entry availability. It does not stop the container or unpublish independent MF packages.

## Risks / Trade-offs

Merge by explicit service ID/key, never by URL or display name. Show missing probes as unknown. Preserve permissions, expected revisions and suppression of late polling responses.
