FROM node:24-bookworm-slim AS build
WORKDIR /src/hosted
COPY hosted/package.json hosted/package-lock.json ./
RUN npm ci --ignore-scripts
COPY hosted/scripts/copy-engine.mjs scripts/
COPY force-app/main/default/staticresources/odDocify.resource force-app/main/default/staticresources/odDocifyFonts.resource ../force-app/main/default/staticresources/
COPY force-app/main/default/lwc/odDocify/docifyGlue.js ../force-app/main/default/lwc/odDocify/
COPY vendor/docify/VERSION ../vendor/docify/
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production OD_HOST=0.0.0.0
COPY --from=build /src/hosted/package.json ./
COPY --from=build /src/hosted/node_modules ./node_modules
COPY --from=build /src/hosted/engine ./engine
COPY hosted/src ./src
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=4s --start-period=15s --retries=3 CMD ["node", "src/healthcheck.mjs"]
CMD ["node", "src/main.mjs"]
