FROM node:22-bookworm-slim AS build
WORKDIR /app/client
RUN corepack enable && corepack prepare pnpm@10.11.0 --activate
COPY client/package.json client/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY client/ ./
RUN pnpm build
    
FROM nginx:stable-alpine
COPY --from=build /app/client/dist /usr/share/nginx/html/workflow
