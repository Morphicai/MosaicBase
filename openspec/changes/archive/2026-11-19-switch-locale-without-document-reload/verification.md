# Verification

The isolated Portal and independently installed blog passed 11 checks, with 10 unrelated optional checks skipped. Browser assertions kept a document marker across each language change. The home updated server-rendered branding; the blog kept the previous content after a failed fragment read, retried without saving the same preference twice, and kept the form destination and each unsent comment draft with the displayed article. The standalone Docker build and comment store tests passed.

The local Portal was upgraded on port 8086. Mosaic deployed blog commit `48351ed` as deployment `#20` and reported healthy. The signed fragment returned `private, no-store`; Microsoft Edge verified both languages on the home and `/blog/4` with zero document requests, then used the existing SDK login and verified both comment destinations and draft restoration. The admin moderation entry could still read the existing eight approved comments.
