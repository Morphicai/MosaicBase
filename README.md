# Mosaic Base

<p><img src="packages/brand/assets/mosaic-base-mark.svg" alt="Mosaic Base logo" width="100"></p>

**English** · [简体中文](zh-CN/README.md) · [Documentation](docs/README.md)

Mosaic Base is a self-hosted platform for publishing content and running business apps. It includes a CMS, identity and permissions, and a Gateway that routes visitors to your apps.

## Quick start — run it

From this repository checkout, use Docker to start one container with the site, Admin and databases.

```sh
docker build -f Dockerfile.single -t mosaic:local .

docker run -d --name mosaic --stop-timeout 120 \
  -p 127.0.0.1:8086:8086 -p 127.0.0.1:8090:8090 \
  -v mosaic-data:/data \
  -e SITE_PUBLIC_URL=http://127.0.0.1:8086 \
  -e MOSAIC_ADMIN_PUBLIC_URL=http://127.0.0.1:8090 \
  -e MOSAIC_OAUTH_ISSUER=http://127.0.0.1:8086 \
  -e MOSAIC_MCP_RESOURCE_URL=http://127.0.0.1:8086/mcp \
  mosaic:local
```

To skip the build, use `ghcr.io/morphicai/mosaic:1.2.0` in place of `mosaic:local` in the run command.

1. Open [Admin Setup](http://127.0.0.1:8090/setup) and create your administrator.
2. Sign in, then open the [site](http://127.0.0.1:8086).

To publish content, use a build with the current content setup and follow the [article guide](docs/CONTENT.md#article-workflow).

Keep the `mosaic-data` volume when you replace the container. For HTTPS, Coolify or separate containers, see [Self-hosting](docs/SELF_HOSTING.md).

## What it can do

| I want to | Start here |
| --- | --- |
| Publish articles, manage media or change the site | [Content](docs/CONTENT.md) · [Media](docs/MEDIA.md) · [Site settings](docs/SITE_CONFIGURATION.md) |
| Read content or connect an MCP client | [SDK and MCP](docs/SDK.md) |
| Add my own app | [Application integration](docs/APPLICATIONS.md) · [Notes example](examples/mosaic-notes/README.md) |
| Deploy an app from Git or an image | [Application deployment](docs/DEPLOY_APPLICATION_GUIDE.md) (Chinese) · [Delivery reference](docs/DEPLOY_DELIVERY.md) |

## Develop & extend

Use the [developer journey](docs/DEVELOPER_JOURNEY.md) to go from a running instance to an app. To work on Mosaic Base itself, follow the [local development setup](docs/ENVIRONMENT.md#local-startup) and [contributing guide](CONTRIBUTING.md).

Repositories, packages and images use the identifiers in [Naming](docs/NAMING.md). See [Architecture](ARCHITECTURE.md) for how the platform fits together.

## Status & limitations

Version 1.2.0 includes content publishing and the bundled Blog. Use the 1.2.0 image or its matching source for this guide. See [SDK distribution](docs/SDK.md#where-packages-come-from) and [release status](docs/PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度) (Chinese).

## License

MIT, copyright Morphix. See [third-party licenses](THIRD_PARTY_NOTICES.md) and [security reporting](SECURITY.md).
