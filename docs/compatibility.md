# Compatibility with PaferaFileServer

ShibaFileServer is a port of PaferaFileServer. It has the same HTTP API and the
same formats, but not the same names, so the two cannot share a configuration
folder or send files to each other. To move over, rename the files.

These parts are different:

- **Names.** `paferafileserver` is `shibafileserver` in every file name,
  `X-Pafera-` is `X-Shiba-` in HTTP headers, `.paferapolicy` is `.shibapolicy`,
  and the variables `PAFERA_*` are `SHIBAFILESERVER_*`.
- **Not built:** mDNS discovery (the server tries the addresses of the local
  /24 network instead), passkeys, search by meaning (semantic search), a watch
  on the whole tree, operational alerts, and `pfs sync`.
- **Trusted proxies.** `trustedproxies` has no effect, and `X-Forwarded-For` is
  not used.
- **Tokens.** An API token whose `expires` is not a whole number is refused.
  PaferaFileServer lets it work for ever.
- **WebDAV.** Locks compare paths without regard to case. A login that is
  refused by the rate limit answers 401.
- **Compression.** The built-in browser files are sent as gzip. Other answers
  are not compressed, and there is no Brotli.

[Configuration](configuration.md#accepted-but-without-effect) lists the keys
that are read and ignored.
