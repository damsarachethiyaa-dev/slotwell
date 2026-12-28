FROM node:26-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:26-alpine
WORKDIR /app
ENV HOST=0.0.0.0 PORT=4600 DATABASE=/data/slotwell.db
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server ./server
COPY --from=build /app/web/dist ./web/dist
RUN mkdir /data && chown node /data
USER node
VOLUME /data
EXPOSE 4600
HEALTHCHECK --interval=10s --start-period=5s CMD wget -qO- http://127.0.0.1:4600/api/shop || exit 1
CMD ["node", "server/main.ts"]
