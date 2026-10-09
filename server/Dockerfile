FROM node:22-bookworm-slim AS build
WORKDIR /app/server
RUN corepack enable && corepack prepare pnpm@10.11.0 --activate
COPY server/package.json server/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY server/ ./
RUN pnpm build && pnpm prune --prod

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3184
WORKDIR /app/server
COPY --from=build --chown=node:node /app/server/package.json ./
COPY --from=build --chown=node:node /app/server/node_modules ./node_modules
COPY --from=build --chown=node:node /app/server/dist ./dist
COPY --from=build --chown=node:node /app/server/drizzle ./drizzle
COPY --from=build --chown=node:node /app/server/assets ./assets
RUN mkdir -p .data outbox && chown -R node:node .data outbox
USER node
EXPOSE 3184
CMD ["node", "dist/main.js"]
