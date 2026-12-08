package main

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"sort"
	"sync"
	"sync/atomic"
	"time"
)

func main() {
	urlStr := flag.String("url", "", "target URL")
	method := flag.String("method", "GET", "HTTP method")
	bodyStr := flag.String("body", "", "JSON body")
	authStr := flag.String("auth", "", "Authorization header")
	concurrency := flag.Int("c", 50, "concurrency")
	total := flag.Int("n", 10000, "total requests")
	flag.Parse()

	transport := &http.Transport{
		MaxIdleConns:        *concurrency * 2,
		MaxIdleConnsPerHost: *concurrency * 2,
		IdleConnTimeout:     30 * time.Second,
	}
	client := &http.Client{Transport: transport}
	bodyBytes := []byte(*bodyStr)

	doReq := func() error {
		var rdr io.Reader
		if len(bodyBytes) > 0 {
			rdr = bytes.NewReader(bodyBytes)
		}
		req, err := http.NewRequest(*method, *urlStr, rdr)
		if err != nil {
			return err
		}
		if len(bodyBytes) > 0 {
			req.Header.Set("Content-Type", "application/json")
		}
		if *authStr != "" {
			req.Header.Set("Authorization", *authStr)
		}
		resp, err := client.Do(req)
		if err != nil {
			return err
		}
		_, _ = io.Copy(io.Discard, resp.Body)
		resp.Body.Close()
		if resp.StatusCode >= 400 {
			return fmt.Errorf("status %d", resp.StatusCode)
		}
		return nil
	}

	for i := 0; i < 300; i++ {
		if err := doReq(); err != nil {
			fmt.Fprintf(os.Stderr, "warmup err: %v\n", err)
			os.Exit(1)
		}
	}

	latencies := make([]float64, *total)
	var counter atomic.Int64
	var wg sync.WaitGroup
	start := time.Now()

	for w := 0; w < *concurrency; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for {
				idx := int(counter.Add(1) - 1)
				if idx >= *total {
					return
				}
				t0 := time.Now()
				if err := doReq(); err != nil {
					fmt.Fprintf(os.Stderr, "req err: %v\n", err)
					os.Exit(1)
				}
				latencies[idx] = float64(time.Since(t0).Microseconds()) / 1000.0
			}
		}()
	}
	wg.Wait()
	elapsed := time.Since(start)
	sort.Float64s(latencies)

	res := map[string]any{
		"rps":     float64(*total) / elapsed.Seconds(),
		"p50Ms":   latencies[len(latencies)*50/100],
		"p95Ms":   latencies[len(latencies)*95/100],
		"p99Ms":   latencies[len(latencies)*99/100],
		"totalMs": float64(elapsed.Microseconds()) / 1000.0,
	}
	b, _ := json.Marshal(res)
	fmt.Println(string(b))
}
