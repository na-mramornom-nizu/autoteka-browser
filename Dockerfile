FROM node:24-bookworm-slim
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright NODE_ENV=production HOST=0.0.0.0 REVIEW_CONTAINER=render
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
 && ./node_modules/.bin/playwright install --with-deps --only-shell chromium \
 && chmod -R a+rX /ms-playwright
COPY server/ ./server/
COPY src/ ./src/
USER node
EXPOSE 10000
CMD ["node","server/main.mjs"]
