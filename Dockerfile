FROM node:22-slim

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev 2>/dev/null || npm install --omit=dev
COPY src ./src

ENV DATA_DIR=/data
VOLUME ["/data"]

CMD ["node", "src/index.mjs"]
