# Not run where this was written, for lack of Docker. CI builds and opens it.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build:web

FROM nginxinc/nginx-unprivileged:alpine
COPY --from=build /app/dist-web /usr/share/nginx/html
EXPOSE 8080
