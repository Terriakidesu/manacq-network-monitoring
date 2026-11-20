const port = Number(process.env.FIXTURE_PORT ?? 18_080);
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error("FIXTURE_PORT must be a valid TCP port");
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  fetch(request) {
    const pathname = new URL(request.url).pathname;
    if (pathname === "/health") {
      return Response.json({
        fixture: true,
        message: "Controlled local HTTP target",
      });
    }
    return new Response("Controlled local fixture response\n", {
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  },
});

console.info(
  JSON.stringify({
    event: "test_fixture.started",
    fixture: "local-http-target",
    host: server.hostname,
    port: server.port,
  }),
);

const stop = () => {
  server.stop(true);
  console.info(JSON.stringify({ event: "test_fixture.stopped", port: server.port }));
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

export {};
