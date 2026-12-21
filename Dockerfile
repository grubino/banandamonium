# --- Stage 1: build the frontend bundle -------------------------------------
FROM node:24-alpine AS frontend
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci
COPY frontend ./frontend
RUN npm run build

# --- Stage 2: build the Play application ------------------------------------
FROM sbtscala/scala-sbt:graalvm-jdk-community-25.0.2_1.13.2_3.3.9 AS backend
WORKDIR /build
COPY build.sbt ./
COPY project ./project
RUN sbt -batch update
COPY app ./app
COPY conf ./conf
COPY public ./public
COPY --from=frontend /build/public/javascripts/app.js public/javascripts/app.js
RUN sbt -batch stage

# --- Stage 3: runtime --------------------------------------------------------
FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=backend /build/target/universal/stage ./
ENV MONGO_URL=mongodb://mongo:27017/banandamonium
EXPOSE 9000
ENTRYPOINT ["./bin/banandamonium-api"]
