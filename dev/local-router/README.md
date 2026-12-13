# local-router

One shared Traefik for all local projects on a machine, as a replacement for the
DDEV router. Any project that ships this directory installs it on first use; the
project with the newest `VERSION` (in the script) updates the installation.

```bash
dev/local-router/local-router ensure trek.localhost
dev/local-router/local-router ensure www.example.de.local,backend.example.de.local
dev/local-router/local-router status
dev/local-router/local-router down       # stop the router
dev/local-router/local-router release    # stop it only if no other project is attached
```

`ensure` takes domains comma-separated, as several arguments, or both. It is
idempotent and:

1. installs or updates the router in `~/.local/share/local-router`
   (`LOCAL_ROUTER_HOME` overrides it; also honours `XDG_DATA_HOME`);
2. creates the Docker network `traefik` if missing;
3. creates a mkcert certificate per domain in `certs/` plus a Traefik TLS file in
   `dynamic/`, picked up without a restart; existing certificates are kept;
4. warns when a domain does not resolve to this machine (`*.localhost` does on its
   own, other names need a hosts entry such as `127.0.0.1 www.example.de.local`);
5. starts the router on `127.0.0.1:80/443` (HTTP redirects to HTTPS) unless it runs.

Requirements: Docker, `mkcert` with its CA installed once (`mkcert -install`).
The router cannot run while another proxy holds ports 80/443 (`ddev poweroff`
stops DDEV's).

## Attaching a project

The web container joins the external network and declares its router by labels.
Router and service names are global across all projects, so prefix them.

```yaml
services:
  web:
    labels:
      - traefik.enable=true
      - traefik.docker.network=traefik
      - traefik.http.routers.myproject.rule=Host(`www.example.de.local`) || Host(`backend.example.de.local`)
      - traefik.http.routers.myproject.entrypoints=websecure
      - traefik.http.services.myproject.loadbalancer.server.port=80
    networks: [default, traefik]

networks:
  traefik:
    external: true
```

TLS is on for every router on `websecure`; the certificate is chosen by the
requested host name.

## Security

The router mounts the Docker socket read-only to read labels; the socket still
grants control over the host's Docker. It only publishes on `127.0.0.1`.
