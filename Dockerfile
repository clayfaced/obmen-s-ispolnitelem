# syntax=docker/dockerfile:1

# Образы собираются из репозитория. Цели:
# - `app` — API, фоновый процесс и разовый migrate (один код, разные команды запуска);
# - `emulator` — эмулятор исполнителя.
ARG NODE_IMAGE=node:26.15.1-alpine

# Файлы package.json всех пакетов: без них npm ci не сверит package-lock.json.
FROM ${NODE_IMAGE} AS manifests
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/emulator/package.json apps/emulator/

# Сборка: контракты, интерфейс, API и эмулятор.
FROM manifests AS build
RUN npm ci
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN npm run build

# Зависимости времени выполнения, без dev-зависимостей.
FROM manifests AS app-deps
RUN npm ci --omit=dev --workspace=@obmen/api

FROM manifests AS emulator-deps
RUN npm ci --omit=dev --workspace=@obmen/emulator

FROM ${NODE_IMAGE} AS app
ENV NODE_ENV=production
WORKDIR /app
COPY --from=app-deps /app ./
COPY --from=build /app/packages/contracts/dist packages/contracts/dist
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/web/dist apps/web/dist
WORKDIR /app/apps/api
USER node
EXPOSE 8080
CMD ["node", "--enable-source-maps", "dist/main.js"]

FROM ${NODE_IMAGE} AS emulator
ENV NODE_ENV=production
WORKDIR /app
COPY --from=emulator-deps /app ./
COPY --from=build /app/apps/emulator/dist apps/emulator/dist
COPY apps/emulator/public apps/emulator/public
WORKDIR /app/apps/emulator
USER node
EXPOSE 8081
CMD ["node", "--enable-source-maps", "dist/main.js"]
