# syntax=docker/dockerfile:1
# MinIO's official security release is distributed as source. Build from the
# fixed upstream tag rather than relying on the removed public image.
FROM golang:1.24.8-bookworm AS build
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go install github.com/minio/minio@RELEASE.2025-10-15T17-29-55Z \
    && mkdir -p /licenses \
    && find /go/pkg/mod/github.com/minio/ -path '*/minio@*/LICENSE' -exec cp {} /licenses/LICENSE \;

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 storage && useradd --uid 10001 --gid storage --no-create-home storage \
    && mkdir -p /data && chown storage:storage /data
COPY --from=build /go/bin/minio /usr/local/bin/minio
COPY --from=build /licenses /usr/share/doc/minio
USER storage
EXPOSE 9000
ENTRYPOINT ["minio"]
CMD ["server", "/data"]
