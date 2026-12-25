# @zaki/mobile-van

Offline PWA for van drivers, plus the Owner Executive Dashboard.

Served at `/van/`. The owner's board is at `/van/proprietaire` (`src/owner/`): it signs in with the
session of the office, needs the network, keeps no figure on the phone, and shares its parts with
the office page through `@zaki/ui/owner`. A phone where the owner signed in opens there again.

Sample data: `vite --mode mock`. `?reseau=non` cuts the network of the van, and
`?proprietaire=ferme` answers the owner as without the module.

