# auth-ui-presentation Specification

## Purpose
Provide recognizable, provider-neutral login method presentation and application customization while allowing installed supplier components to own their authentication interaction and keeping platform session completion authoritative.

## Requirements

### Requirement: Login method logos
Methods SHALL support an optional public logo URL and dark-theme variant. UI SHALL resolve application overrides, supplier images, standard slug icons and a generic fallback. Logos SHALL NOT become executable HTML or script. Invalid logo metadata SHALL be rejected by the provider contract.

#### Scenario: Supplier image fails
- **WHEN** a supplier logo fails to load
- **THEN** the UI displays the standard slug icon or generic fallback and keeps the method usable

#### Scenario: Same brand on multiple paths
- **WHEN** several published methods share the google slug
- **THEN** each remains selectable by its connectionKey and uses the Google brand icon by default

### Requirement: Method selection and custom content
UI SHALL display form/custom-ui tabs above their content and redirect methods as icon-only buttons below. Available form input SHALL be shown initially even when the Realm default is a redirect. Custom components SHALL start only after explicit activation. Successful cancellation SHALL return to the default input tab without a cancellation error. Icon-only buttons SHALL retain accessible names and tooltips; paths SHALL remain independent. Tab focus SHALL support arrow/Home/End navigation without starting authentication.

#### Scenario: Form and social login are available
- **WHEN** a Realm publishes form methods and redirect methods
- **THEN** inputs appear beneath top tabs and redirect icons appear below the inputs, including when the default path is a redirect

#### Scenario: Keyboard method selection
- **WHEN** a user moves tab focus with arrow keys
- **THEN** no custom authentication begins until the tab is activated with Enter, Space or a click

#### Scenario: Supplier cancels
- **WHEN** a custom component successfully cancels its transaction
- **THEN** the default input tab is shown and no platform session is created

#### Scenario: Late supplier completion
- **WHEN** a user leaves a component before an in-flight supplier action completes
- **THEN** the stale callback cannot complete login and its old transaction is cancelled

### Requirement: Component loading and failure recovery
UI SHALL contain component loading and rendering failures, allow retry or return, and display a user-readable missing-component message. Supplier content SHALL retain its own steps and SHALL NOT be forced into a shared authentication state machine.

#### Scenario: Component throws
- **WHEN** an installed custom component throws during rendering
- **THEN** the panel remains available with retry and return actions and the failed transaction is cancelled

### Requirement: Application appearance and SSR
Applications SHALL be able to select card/embedded presentation, theme tokens and custom icon rendering. SSR SHALL render available configuration and safe placeholders without creating custom authentication transactions or executing browser-only supplier code.

#### Scenario: Embedded custom appearance
- **WHEN** an application supplies embedded appearance and custom icon rendering
- **THEN** the content uses the host's surface and selected appearance without a second card, and the custom icon takes precedence
