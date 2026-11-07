# Phone OTP: ownership and recovery boundaries

A phone number is a mutable login alias — not a person and not a permanent primary key. The
Supabase phone OTP driver is implemented; whether it is usable depends on the upstream switch, the
SMS channel, adapter configuration and project publication. Platform-native SMS and identifier
delivery are different capabilities: an unconfigured one must never be presented as available.

## Single factor and number recycling

After a carrier recycles number P, the new holder can receive codes. An OTP alone cannot tell
whether that person is still the original account owner. If the provider still returns the original
account's stable subject, the platform reuses that stable account — SMS evidence cannot reveal a
change of hands.

This differs from a signed-in user B trying to bind A's number: the formal unique key never moves
from A to B automatically. A new identity cannot take over an old account on the strength of an
occupied number either — independent account proof is required. Signing in through a stable
identity and explicitly binding an identifier are two separate chains.

## Recovery and sensitive resources

- A project that uses phone as its primary entry point should configure an independent recovery
  path that does not depend on sending another OTP to the same number.
- Rebinding or unbinding requires a recent authentication, proof of the new number and the
  configured notification channels; without them the operation is refused.
- Resources are authorized by Realm/Domain and authentication strength. A completed extra step can
  never be inferred from a method's name, and an undelivered step-up flow is not claimed to exist.
- Ownership disputes record their disposition only — no user or business data is merged
  automatically.

The unique index in the source prevents one formal number from mapping to two users; it does not
identify humans. Real SMS delivery and recovery are evidenced separately in the
[acceptance guide (Chinese)](AUTH_ACCEPTANCE.md), and setup is in
[Supabase phone OTP](AUTH_SUPABASE_PHONE_OTP.md).
