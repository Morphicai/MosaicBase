# Spec Delta

## ADDED Requirements

### Requirement: The React site host exposes reactive visitor locale
The React site host SHALL expose a hook backed by the browser locale subscription and initialized with the server snapshot. The default site SHALL update the server-rendered portions of the current route without reloading the browser document.

#### Scenario: React descendants respond to a saved preference
- **WHEN** any component successfully changes the shared visitor locale
- **THEN** subscribed React descendants read the new locale, and the default site updates localized server content while keeping the current document and address.
