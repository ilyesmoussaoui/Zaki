# @zaki/sync-protocol

Envelope format, signing and verification, and the outbox state machine shared by vans, local servers and the cloud.

**Rule:** No storage: the caller supplies an adapter (IndexedDB or PostgreSQL).
