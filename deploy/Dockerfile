# I build the vanilla frontend first, then copy the result into the official
# PocketBase image so production is a single small container
FROM node:24-alpine AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM docker.io/generik/pocketbase:latest
COPY --from=web /app/pb/pb_public /pb/pb_public
COPY pb/pb_migrations /pb/pb_migrations
COPY pb/pb_hooks /pb/pb_hooks
