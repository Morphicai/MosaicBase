# portable-agent-knowledge Specification

## Purpose
Provide a versioned, portable reference that external agents can use to understand Mosaic and complete operator and application development workflows.

## Requirements

### Requirement: Self-contained agent reference
Mosaic SHALL provide an OKF v0.2 bundle covering platform boundaries, administration, independent app development and integration. The bundle SHALL exclude environment credentials and SHALL be readable without a running Mosaic instance or MCP server.

#### Scenario: Learn the application delivery workflow
- **WHEN** an agent opens the bundle index with no running services
- **THEN** it can follow the app and operator guides from registration through deployment, approval and verification.
