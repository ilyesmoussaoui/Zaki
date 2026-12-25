# reports-exports

Read models, client statements, dashboards, owner alerts and digests, PDF and Excel jobs.

|                |                                              |
| -------------- | -------------------------------------------- |
| Layer          | 6                                            |
| Gated by       | `owner_alerts`                               |
| Owns           | report definitions, export jobs, alert rules |
| First built in | Phase 4                                      |

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).
