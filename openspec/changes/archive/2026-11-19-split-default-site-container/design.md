## Decisions

- Reuse 8184/8185 from the port registry. Publish only Portal; route default pages, Next assets and browser MF through it. Core and Portal read the same private URL for the standard topology.
- Package the Next build and browser MF into the site's own image. Portal's production dependency closure excludes the site. Retain the embedded renderer as an explicit source-only option for existing development fixtures.
- Register the existing application key with the site's direct health endpoint. On upgrade, change only the stock embedded address and its health path, using the service configuration revision. Keep the saved application mapping, data volumes, and credentials.
