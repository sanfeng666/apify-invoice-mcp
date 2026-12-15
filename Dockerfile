FROM node:22-alpine

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund || npm install --omit=dev --no-audit --no-fund

COPY .actor ./.actor
COPY src ./src

ENV NODE_ENV=production
CMD ["node", "src/main.js"]
