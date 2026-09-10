FROM ghcr.io/foundry-rs/foundry:v1.8.1

USER root
WORKDIR /work/contracts

COPY foundry.toml remappings.txt ./
COPY src ./src
COPY script ./script
COPY test ./test
COPY lib ./lib
COPY deployments ./deployments
COPY docker-deploy.sh /deploy.sh

RUN chmod +x /deploy.sh && forge build

ENTRYPOINT ["/deploy.sh"]
