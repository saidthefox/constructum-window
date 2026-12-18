# The isolated brain origin. Built from the repository root:
#   docker build -f brain/Dockerfile --build-arg SYSTEMA_VCS_REF=<40-hex commit> .
# It ships no Window code and the Window image ships none of this directory.
FROM node:24-slim@sha256:2fe369e969550cde8e867afc3fe370b260140cab4a23d467074295b42163d553
ARG SYSTEMA_VCS_REF
RUN printf '%s\n' "$SYSTEMA_VCS_REF" | grep -Eq '^[0-9a-f]{40}$'
LABEL org.opencontainers.image.revision="$SYSTEMA_VCS_REF"
WORKDIR /brain
ENV NODE_ENV=production
RUN printf '{"type":"module","private":true}\n' > package.json
# The development-only mock engine (engine-mock.js) is deliberately not copied.
COPY brain/server.js brain/contract.js brain/frame.html brain/frame.js brain/engine-webllm.js brain/engine-local.js brain/models.json brain/VENDOR.json ./
COPY brain/vendor ./vendor
EXPOSE 3012
USER node
CMD ["node", "server.js"]
