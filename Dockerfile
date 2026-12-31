FROM node:24-bookworm-slim AS base
WORKDIR /app
COPY package.json package-lock.json ./
COPY admin/package.json admin/
COPY student/package.json student/
COPY coach/package.json coach/
FROM base AS build
RUN npm ci -w admin --include=dev --ignore-scripts --no-audit --no-fund
COPY admin/ admin/
RUN npm run build -w admin
FROM base AS runtime
RUN npm ci -w admin --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/admin/dist/ admin/dist/
COPY --chown=node:node admin/server/ admin/server/
ENV NODE_ENV=production PORT=8080
USER node
RUN node --input-type=module -e "await import('./admin/server/index.mjs')"
EXPOSE 8080
CMD ["node","admin/server/index.mjs"]
