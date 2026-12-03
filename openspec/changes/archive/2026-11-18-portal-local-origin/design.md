## Decision

Portal redirects page GET and HEAD requests from the alternate loopback host on the same
port. The target origin comes from configuration and retains the requested path and query.
API calls, writes and browser assets continue along their existing routes. The local
experience uses `127.0.0.1:8086` because its browser modules and blog write policy already
use that origin.
