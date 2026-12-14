# Global Legal Desk: production image (Node 24 for the built-in node:sqlite).
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production GLD_MODE=production HOST=0.0.0.0 PORT=3000 GLD_DB=/data/gld.sqlite NODE_NO_WARNINGS=1
COPY package.json package-lock.json ./
# tsx (a dev dependency) runs the TypeScript sources directly; no build step.
RUN npm ci --include=dev --no-audit --no-fund && npm cache clean --force
COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:3000/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node_modules/.bin/tsx", "src/gld/server.ts"]
