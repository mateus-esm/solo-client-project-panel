---
name: Service checklist template mirror
description: Keep execution-service checklist content and completion rules aligned between the API and field portal.
---
Service checklist templates are currently defined in both the API and installer portal. The API uses its copy to validate item updates and enforce completion/evidence requirements; the portal copy renders the checklist and calculates what remains.

**Why:** The API and the installer portal are separate packages and the API must not trust checklist keys or completion state supplied by a browser.

**How to apply:** When changing a service checklist, update both copies together and preserve identical item keys, evidence requirements, and service-type aliases. Prefer an API-served template if this duplication becomes a recurring source of drift.
