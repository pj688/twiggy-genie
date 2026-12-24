FROM node:24-slim

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --production=false

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3001
ENV DATABASE_PATH=/app/data/twiggy.db

EXPOSE 3001

CMD ["node", "dist/server/index.js"]
