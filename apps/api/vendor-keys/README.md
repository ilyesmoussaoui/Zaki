# Vendor keys

Public keys that this release trusts. A customer's server accepts a licence, an activation or an update only when it is signed by one of them.

- Add the key of the control plane with `./docker/generate-secrets.sh public-key`, commit the `.pem` file, and build the release.
- Add a new key one release before the control plane signs with it. Remove the old one after its last licence has ended.
- Never put a private key here. The private half is `docker/secrets/license_signing_key` on the vendor's cloud, with a copy kept offline.

Without any key in this folder, an on-premise installation refuses to start.
