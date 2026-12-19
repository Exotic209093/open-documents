# Build from the repository root: docker build -f hosted/Dockerfile .
# Release images are built by hosted/scripts/publish-image.mjs, which passes the build arguments.
# The Docify engine inside (engine/docify_wasm_bg.wasm, engine/docifyGlue.mjs) is covered by the
# Docify Binary Licence in engine/LICENSE.txt (vendor/docify/LICENSE), not Apache-2.0. The fonts
# keep their own licences, also in engine/.
ARG NODE_IMAGE=node:24.24.0-bookworm-slim

FROM ${NODE_IMAGE} AS build
WORKDIR /src/hosted
COPY hosted/package.json hosted/package-lock.json ./
RUN npm ci --ignore-scripts
COPY hosted/scripts/copy-engine.mjs scripts/
COPY force-app/main/default/staticresources/odDocify.resource force-app/main/default/staticresources/odDocifyFonts.resource force-app/main/default/staticresources/odDocifyFontsCjk.resource ../force-app/main/default/staticresources/
COPY force-app/main/default/lwc/odDocify/docifyGlue.js force-app/main/default/lwc/odDocify/docxProperties.js ../force-app/main/default/lwc/odDocify/
COPY vendor/docify/VERSION ../vendor/docify/
# The source commit, reported by GET /v1/health. Empty when building by hand.
ARG OD_REVISION=
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM ${NODE_IMAGE}
ARG OD_VERSION=dev
ARG OD_REVISION=
LABEL org.opencontainers.image.title="Open Documents hosted renderer" \
      org.opencontainers.image.description="Renders merged Open Documents HTML to PDF and DOCX with the Docify engine" \
      org.opencontainers.image.source="https://github.com/Exotic209093/open-documents" \
      org.opencontainers.image.documentation="https://github.com/Exotic209093/open-documents/blob/main/docs/hosted.md" \
      org.opencontainers.image.version="${OD_VERSION}" \
      org.opencontainers.image.revision="${OD_REVISION}" \
      org.opencontainers.image.licenses="Apache-2.0 AND LicenseRef-Docify-Binary-Licence AND MPL-2.0 AND OFL-1.1 AND Bitstream-Vera"
WORKDIR /app
ENV NODE_ENV=production OD_HOST=0.0.0.0
COPY LICENSE ./
COPY --from=build /src/hosted/package.json ./
COPY --from=build /src/hosted/node_modules ./node_modules
COPY --from=build /src/hosted/engine ./engine
COPY hosted/src ./src
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=4s --start-period=15s --retries=3 CMD ["node", "src/healthcheck.mjs"]
CMD ["node", "src/main.mjs"]
