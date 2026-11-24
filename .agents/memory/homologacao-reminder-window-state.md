---
name: Homologação reminder window state
description: Distinguishing an out-of-window deferral from a normal future reminder.
---
Persist a separate waiting-for-window marker when deferring a homologação reminder. Do not infer deferral from `nextAt` alone: the same timestamp also represents the normal first-reminder delay and interval cooldown.

**Why:** The first reminder has no prior attempt timestamp, so once its due time is replaced with the next allowed window, the original due state cannot be reconstructed from the remaining timestamps.

**How to apply:** Keep the marker in sync with reminder transitions: clear it on schedule reset, attempt start, cancellation, completion, or send; expose it only while the saved next time is still in the future and the reminder remains applicable.
