---
name: Financial visibility rules for portals
description: Which financial fields installers/technicians may see, and how private file access is authorized
---

**Rule:** Installer and homologation-technician APIs must never return internal financials — `valorProposto`, `custoLogistica`, `outrosCustos`, `valorServico` (client-facing value). They only see `valorFechado`, payment status/forma, and contract status. Enforce with explicit projections/omissions in `routes/installer.ts` (`toInstallerService`) and the homologacao project-detail service select.

**Why:** Mateus explicitly required teams to see only the agreed value; a code-review round caught full-row `select()`s leaking costs.

**How to apply:** Any new endpoint or field on services/projects that reaches the installer or homologacao routers needs an explicit allow-list projection, not `select()` spread.

**Private files:** `/api/storage/objects/*` is authorization-aware: admin session → all; client session → own project documents; installer session → own team's contract/comprovante + own member photos/docs. Any NEW file-bearing column must be added to that route's ownership checks or its links 403 for the intended user.

**Own payment details exception:** A homologation technician may see their own saved payment method, PIX and bank details, read-only in Financeiro. This does not grant access to another profile or to a project's payment destination retained from a previous assignment.

**Why:** The user requested this read-only check so technicians can spot mistakes, while requiring account/payment defaults to stay private elsewhere.

**How to apply:** Scope the payment-profile lookup to the authenticated technician, never a requested account ID. Do not add private profile or project bank/contact snapshots to general portal responses.

**Signed proposal precedence:** At installer contract signature, accepted proposal payment terms take precedence over older service values and profile defaults. Preserve project overrides during ordinary reassignment, but do not preserve obsolete terms in preference to the contract being signed.

**Why:** Keeping an old service payment method at signature can contradict the agreement the team just accepted; profile defaults must not change agreed contract terms.

**How to apply:** Treat signing as confirmation of the accepted proposal, not as ordinary blank-field prefilling.
