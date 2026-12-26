# syntax=docker/dockerfile:1

FROM node:22-alpine AS frontend-builder
WORKDIR /frontend

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./
RUN npm run build

FROM golang:1.27-alpine AS backend-builder
WORKDIR /src

COPY backend/go.mod backend/go.sum ./
RUN go mod download

COPY backend/*.go ./
COPY backend/api ./api
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/server .

FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata \
  && adduser -D -H -u 10001 app

WORKDIR /app
COPY --from=backend-builder /out/server /app/server
COPY --from=frontend-builder /frontend/dist/frontend/browser /app/frontend

USER app

ENV PORT=8080 \
    FRONTEND_DIR=/app/frontend

EXPOSE 8080
CMD ["/app/server"]
