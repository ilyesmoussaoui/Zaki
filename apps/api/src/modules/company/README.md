# company

The company's own settings: contacts, delivery-note authorisation, employer numbers, logo. Its legal identity comes from the control plane.

| | |
|---|---|
| Layer | 0 |
| Gated by | none, always on |
| Owns | the settings columns of dossiers; reads establishments |
| First built in | Phase 2 |

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).
