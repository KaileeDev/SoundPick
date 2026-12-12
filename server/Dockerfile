FROM node:24-alpine
WORKDIR /app
COPY --chown=node:node server/index.mjs ./server/index.mjs
COPY --chown=node:node mobile/src/lib/playlist-sync.ts ./mobile/src/lib/playlist-sync.ts
RUN mkdir /data && chown node:node /data
USER node
ENV PORT=8787 HOST=0.0.0.0 SYNC_DATA_DIR=/data
EXPOSE 8787
VOLUME ["/data"]
CMD ["node", "server/index.mjs"]
