# Production-style image. The process is started with `node`, not `node --inspect`.
FROM node:20-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build
COPY openapi.yaml ./
COPY migrations ./migrations

ENV NODE_ENV=production

USER node

CMD ["node", "dist/index.js"]
