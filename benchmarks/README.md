# Benchmarks

Run reproducible HTTP throughput & latency benchmarks using the included zero-dependency Go keep-alive load generator (`benchmarks/loadgen.go`):

```bash
cd benchmarks
go build -o loadgen loadgen.go

# Start the demo server on Bun (or Node 22)
bun --no-env-file run ../examples/demo-app/dist/src/main.js &
./loadgen -url http://127.0.0.1:3000/health -c 50 -n 10000
```

## Reference Results (Linux x86_64, Node 22.23.3 & Bun 1.4.5, 10,000 reqs @ 50 concurrency)

| Metric | SpireJS (Bun 1.4.5) | SpireJS (Node 22) | NestJS 11 (Express + ValidationPipe) |
| :--- | :--- | :--- | :--- |
| **Cold Startup** | **30.1 ms** | 135.0 ms | 833.5 ms |
| **Idle Memory (RSS)** | **41.8 MB** | 60.7 MB | 85.7 MB |
| **`GET /orders/:id`** | **18,229 req/s** (`p50: 2.09 ms`) | 10,252 req/s (`p50: 3.93 ms`) | 3,864 req/s (`p50: 9.93 ms`) |
| **Validated `POST /orders`** | **13,931 req/s** (`p50: 3.14 ms`) | 6,015 req/s (`p50: 7.85 ms`) | 2,400 req/s (`p50: 16.84 ms`) |
