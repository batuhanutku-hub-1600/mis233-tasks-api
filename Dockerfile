FROM denoland/deno:2.6.3
WORKDIR /app
COPY deno.json deno.lock* ./
COPY drizzle ./drizzle
COPY src ./src
RUN deno cache --unstable-cron --unstable-kv src/main.ts
RUN mkdir /data && chown deno:deno /data
USER deno
ENV DATABASE_URL=file:/data/tasks.db PORT=8000
EXPOSE 8000
CMD ["run", "--unstable-cron", "--unstable-kv", "--allow-net", "--allow-env", "--allow-read", "--allow-write", "--allow-ffi", "--allow-sys", "src/main.ts"]