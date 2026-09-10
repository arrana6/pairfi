FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

RUN corepack enable && corepack prepare pnpm@10.33.3 --activate

WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1 \
  DATABASE_URL=postgresql://pairfi:pairfi@postgres:5432/pairfi \
  CI=true \
  PAIRFI_DOCKER=1

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY prisma ./prisma

RUN pnpm install --frozen-lockfile

COPY prisma.config.ts tsconfig.json next.config.ts postcss.config.mjs components.json eslint.config.mjs ./
COPY app ./app
COPY components ./components
COPY hooks ./hooks
COPY indexer ./indexer
COPY lib ./lib
COPY public ./public
COPY scripts ./scripts
COPY contracts/deployments ./contracts/deployments

RUN pnpm db:generate

EXPOSE 4173

CMD ["pnpm", "dev"]
