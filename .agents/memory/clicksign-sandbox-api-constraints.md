---
name: Clicksign sandbox API constraints
description: Sandbox-specific configuration and payload behavior for Clicksign API v3.
---

Associate and save the logged-in Clicksign API user's email in Settings → API; a valid token can otherwise return 403 with “E-mail do usuário da API não configurado.”

Send document `metadata` as a JSON object/hash, not a serialized JSON string. Notification options are account-dependent: `document_signed: "none"` may be rejected even though some docs list it as a possible value.

For a completed document, download `links.files.signed`; `links.files.original` is the unsigned source and may still be present.

**Why:** Sandbox tests exposed account-level API verification and payload constraints that are not obvious from the integration code alone.

**How to apply:** For Clicksign API v3 sandbox checks, verify the API user email first, keep metadata as an object, and avoid assuming every communication setting is enabled. Draft-only tests with no activation do not dispatch signer notices.
