# Update this digest deliberately, together with a complete gateway rehearsal.
FROM node:24-slim@sha256:2fe369e969550cde8e867afc3fe370b260140cab4a23d467074295b42163d553
ARG SYSTEMA_VCS_REF
RUN printf '%s\n' "$SYSTEMA_VCS_REF" | grep -Eq '^[0-9a-f]{40}$'
LABEL org.opencontainers.image.revision="$SYSTEMA_VCS_REF"
LABEL org.systema.first-party-license.expression="MIT"
LABEL org.systema.first-party-license.scope="/app/LICENSE"
WORKDIR /app
ENV NODE_ENV=production
COPY package.json server.js public-assets.js public-docs.js mcp-origin.js runtime-config.js device-models.js ./
COPY public ./public
COPY LICENSE ./
COPY THIRD_PARTY_NOTICES.md ./
COPY third_party/licenses ./third_party/licenses
EXPOSE 3011
USER node
CMD ["node", "server.js"]
