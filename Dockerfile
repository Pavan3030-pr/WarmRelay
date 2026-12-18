FROM node:22-alpine AS ui
WORKDIR /ui
COPY web/package*.json ./
RUN npm ci --ignore-scripts
COPY web/ ./
RUN VITE_REHEARSAL=true npm run build

FROM amazoncorretto:21-alpine-jdk AS backend
WORKDIR /app
COPY src/main/java/relay/ relay/
RUN mkdir classes && javac -d classes relay/Api.java relay/Operations.java relay/Local.java relay/Weather.java relay/Planner.java relay/Demo.java

FROM amazoncorretto:21-alpine-jdk
WORKDIR /app
COPY --from=backend /app/classes classes
COPY --from=ui /ui/dist web/dist
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["java","-Xmx256m","-XX:ActiveProcessorCount=2","-cp","classes","relay.Demo"]
