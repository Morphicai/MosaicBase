# Micro frontend composition

## Purpose

Define frontend composition through embed, HTTP zones and a future build-module contract so independently deployed applications share an explicit catalog and authorization boundary without confusing a design draft with an implemented module loader.

## ADDED Requirements

### Requirement: Composition modes have explicit boundaries
The platform SHALL describe embed, zone and module as distinct composition modes. Embed SHALL provide browser isolation, zones SHALL own complete path prefixes and SSR, and the future module contract SHALL describe shared-runtime integration. A mode declaration SHALL NOT replace backend permission checks or imply an unimplemented loader is available.

#### Scenario: Selecting an integration mode
- **WHEN** a team chooses a mode for an independently maintained frontend
- **THEN** the documented isolation, navigation and host responsibilities determine the choice, and service-side authentication remains required

### Requirement: Module contract describes lifecycle and shared peers
The proposed module standard SHALL define a manifest, shared-peer requirements, host context and mount/unmount lifecycle independently of a specific build plugin. Its runtime loader and catalog module entry SHALL require the separate implementation and real-use-case verification recorded in this change's remaining tasks.

#### Scenario: Module capability is still planned
- **WHEN** a module standard draft exists but loader/shared-peer checks are not implemented
- **THEN** the capability remains planned and iframe/zone acceptance is not counted as successful module execution

#### Scenario: Incompatible shared peer at implementation time
- **WHEN** the future host cannot satisfy a module's declared shared peers
- **THEN** the loader rejects mounting instead of silently substituting an incompatible runtime
