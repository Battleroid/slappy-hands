# The finished game and its room server. Run "node tools/build.mjs" first: nothing here compiles Blood.
FROM node:24.22.3-alpine3.24@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server ./server
COPY web ./web
# Stop here if the game has not been built.
RUN test -s web/slappy.wasm && test -s web/gen/hand.bin && test -s web/gen/ids.js
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --start-interval=1s CMD wget -q -O /dev/null "http://127.0.0.1:${PORT:-8080}/health"
CMD ["node", "server/server.mjs"]
