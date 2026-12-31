# Build stage — context is repo root
FROM node:26.13.1-alpine AS build
WORKDIR /app

COPY package*.json ./
COPY tsconfig.base.json ./
COPY scripts/patch-minio-query-string.cjs ./scripts/
COPY packages/schemas/package.json ./packages/schemas/
COPY frontend/package.json ./frontend/

RUN npm ci --workspaces

COPY packages/schemas/ ./packages/schemas/
COPY frontend/ ./frontend/

RUN npm run build -w @portlog/schemas

ARG VITE_API_URL=/api
ENV VITE_API_URL=$VITE_API_URL
RUN npm run build -w @portlog/frontend

# Production stage
FROM nginx:1.31.10-alpine
RUN apk add --no-cache 'libxml2>=2.13.9-r5'
RUN apk add --upgrade --no-cache 'libcrypto3>=3.5.9-r2' 'libssl3>=3.5.9-r2'
COPY --from=build /app/frontend/dist /usr/share/nginx/html
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
