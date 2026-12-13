FROM --platform=$BUILDPLATFORM golang:1.24-alpine AS build

ARG TARGETOS
ARG TARGETARCH

WORKDIR /src
COPY go.mod ./
COPY main.go ./

RUN CGO_ENABLED=0 GOOS=${TARGETOS:-linux} GOARCH=${TARGETARCH:-amd64} \
    go build -trimpath -ldflags="-s -w" -o /out/qollect-collector .

FROM alpine:3.21

RUN apk add --no-cache ca-certificates \
    && addgroup -g 1000 -S qollect && adduser -u 1000 -S -G qollect qollect \
    && mkdir -p /data/events /data/context \
    && chown -R qollect:qollect /data

COPY --from=build /out/qollect-collector /usr/local/bin/qollect-collector

USER qollect
VOLUME ["/data"]
EXPOSE 8080

ENTRYPOINT ["/usr/local/bin/qollect-collector"]
