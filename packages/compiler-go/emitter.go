package main

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"regexp"
	"strings"
)

var pathParamRegex = regexp.MustCompile(`:([A-Za-z0-9_]+)`)

func toVarName(className string) string {
	if className == "" {
		return ""
	}
	return strings.ToLower(className[:1]) + className[1:]
}

func toImportPath(fromDir, targetFilePath string) string {
	rel, err := filepath.Rel(fromDir, targetFilePath)
	if err != nil {
		rel = targetFilePath
	}
	rel = filepath.ToSlash(rel)
	if !strings.HasPrefix(rel, ".") {
		rel = "./" + rel
	}
	return strings.TrimSuffix(rel, ".ts") + ".js"
}

func buildOpenAPISpec(a *AnalysisResult) map[string]any {
	paths := make(map[string]map[string]any)

	for _, comp := range a.OrderedComponents {
		if comp.Kind != "controller" {
			continue
		}
		for _, route := range comp.Routes {
			openAPIPath := pathParamRegex.ReplaceAllString(route.Path, `{$1}`)
			if paths[openAPIPath] == nil {
				paths[openAPIPath] = make(map[string]any)
			}

			var params []OpenAPIParam
			var reqBody map[string]any
			for _, p := range route.Params {
				params = append(params, p.OpenAPIParams...)
				if p.Source == "body" && p.Artifacts != nil {
					reqBody = map[string]any{
						"required": true,
						"content": map[string]any{
							"application/json": map[string]any{
								"schema": p.Artifacts.OpenAPISchema,
							},
						},
					}
				}
			}

			successCode := "200"
			if route.Method == "POST" {
				successCode = "201"
			}

			op := map[string]any{
				"operationId": comp.ClassName + "_" + route.ActionName,
				"tags":        []string{strings.TrimSuffix(comp.ClassName, "Controller")},
				"responses": map[string]any{
					successCode: map[string]any{
						"description": "Success",
						"content": map[string]any{
							"application/json": map[string]any{
								"schema": route.ResponseSchema,
							},
						},
					},
					"400": map[string]any{"description": "Validation error"},
				},
			}
			if len(params) > 0 {
				op["parameters"] = params
			}
			if reqBody != nil {
				op["requestBody"] = reqBody
			}

			paths[openAPIPath][strings.ToLower(route.Method)] = op
		}
	}

	return map[string]any{
		"openapi": "3.1.0",
		"info": map[string]any{
			"title":   "SpireJS Generated API (Go AOT Compiler)",
			"version": "0.2.0",
		},
		"paths": paths,
	}
}

func emitValidatorFn(fnName, paramVar, statements string) string {
	return strings.Join([]string{
		fmt.Sprintf("function %s(%s: unknown): void {", fnName, paramVar),
		"  const issues: ValidationIssue[] = [];",
		indentLines(statements, 2),
		"  if (issues.length > 0) throw new ValidationError(issues);",
		"}",
	}, "\n")
}

func emitCoercionSnippet(rawExpr, targetVar string, coercions []CoercionMeta, normalizeEmpty bool) string {
	lines := []string{fmt.Sprintf("const %s: Record<string, unknown> = { ...%s };", targetVar, rawExpr)}
	if normalizeEmpty {
		// Automatically normalize "" and "null" query params to undefined (eliminating @Transform boilerplate!)
		lines = append(lines,
			fmt.Sprintf("for (const __k of Object.keys(%s)) {", targetVar),
			fmt.Sprintf("  if (%s[__k] === '' || %s[__k] === 'null') delete %s[__k];", targetVar, targetVar, targetVar),
			"}",
		)
	}
	for _, c := range coercions {
		key := mustJSON(c.Prop)
		if c.Kind == "number" {
			lines = append(lines,
				fmt.Sprintf("if (%s[%s] !== undefined && %s[%s] !== '') {", targetVar, key, targetVar, key),
				fmt.Sprintf("  const parsed = Number(%s[%s]);", targetVar, key),
				fmt.Sprintf("  %s[%s] = Number.isNaN(parsed) ? %s[%s] : parsed;", targetVar, key, targetVar, key),
				"}",
			)
		} else if c.Kind == "boolean" {
			lines = append(lines,
				fmt.Sprintf("if (%s[%s] === 'true') %s[%s] = true;", targetVar, key, targetVar, key),
				fmt.Sprintf("else if (%s[%s] === 'false') %s[%s] = false;", targetVar, key, targetVar, key),
			)
		}
	}
	return strings.Join(lines, "\n")
}

func emitAopWrapping(comp *ComponentMeta, varName string) []string {
	var lines []string
	for _, m := range comp.AopMethods {
		origVar := fmt.Sprintf("__orig_%s_%s", varName, m.MethodName)
		lines = append(lines, fmt.Sprintf(
			"  const %s = %s.%s.bind(%s) as (...args: unknown[]) => unknown;",
			origVar, varName, m.MethodName, varName,
		))

		callExpr := fmt.Sprintf("%s(...args)", origVar)
		var rateAspect *AspectMeta
		var cacheAspect *AspectMeta
		hasTx := false
		for i := range m.Aspects {
			if m.Aspects[i].Kind == "transactional" {
				hasTx = true
			}
			if m.Aspects[i].Kind == "rateLimit" {
				rateAspect = &m.Aspects[i]
			}
			if m.Aspects[i].Kind == "cacheable" {
				cacheAspect = &m.Aspects[i]
			}
		}

		if hasTx {
			callExpr = fmt.Sprintf("invokeTransactional(txManager, () => Promise.resolve(%s))", callExpr)
		}
		if cacheAspect != nil {
			opts := map[string]any{"key": cacheAspect.Key, "ttlMs": cacheAspect.TtlMs}
			callExpr = fmt.Sprintf("invokeCacheable(%s, args, () => Promise.resolve(%s), cacheAdapter)", mustJSON(opts), callExpr)
		}
		if rateAspect != nil {
			opts := map[string]any{
				"max":      rateAspect.Max,
				"windowMs": rateAspect.WindowMs,
				"key":      rateAspect.Key,
			}
			callExpr = fmt.Sprintf("invokeRateLimited(%s, () => Promise.resolve(%s), rateLimiter)", mustJSON(opts), callExpr)
		}

		lines = append(lines, fmt.Sprintf(
			"  (%s as unknown as Record<string, unknown>)[%s] = (...args: unknown[]) => %s;",
			varName, mustJSON(m.MethodName), callExpr,
		))
	}
	return lines
}

// formatTypeExpr renders a resolved TypeScript type inline for client.gen.ts (zero cross-file import headaches!).
func formatTypeExpr(reg *TypeRegistry, t *TypeExpr, depth int) string {
	if t == nil || depth > 6 {
		return "unknown"
	}
	resolved := reg.resolve(t, 0)
	if resolved == nil {
		return "unknown"
	}
	switch resolved.Kind {
	case TypeStringLit:
		return mustJSON(resolved.StrVal)
	case TypeNumberLit:
		return fmt.Sprintf("%v", resolved.NumVal)
	case TypeBoolLit:
		return fmt.Sprintf("%v", resolved.BoolVal)
	case TypeNamed:
		switch resolved.Name {
		case "string", "number", "boolean", "null", "undefined", "void", "unknown", "any":
			return resolved.Name
		default:
			return "Record<string, unknown>"
		}
	case TypeArray:
		return fmt.Sprintf("Array<%s>", formatTypeExpr(reg, resolved.Elem, depth+1))
	case TypeUnion:
		var parts []string
		for _, m := range resolved.Members {
			parts = append(parts, formatTypeExpr(reg, m, depth+1))
		}
		return strings.Join(parts, " | ")
	case TypeObject:
		var props []string
		for _, p := range resolved.Props {
			if strings.HasPrefix(p.Name, "__") {
				continue
			}
			opt := ""
			if p.Optional {
				opt = "?"
			}
			props = append(props, fmt.Sprintf("%s%s: %s", p.Name, opt, formatTypeExpr(reg, p.Type, depth+1)))
		}
		return "{ " + strings.Join(props, "; ") + " }"
	}
	return "unknown"
}

func emitClientSDK(a *AnalysisResult) string {
	lines := []string{
		"// ============================================================================",
		"// AUTO-GENERATED TYPED RPC CLIENT BY @spire-ts/compiler-go",
		"// Works in any TypeScript frontend (React, Next.js, Vue) or Node/Bun test.",
		"// ============================================================================",
		"",
		"export interface SpireClientOptions {",
		"  baseUrl: string;",
		"  headers?: Record<string, string>;",
		"  prefix?: string;",
		"}",
		"",
		"export function createSpireClient(options: SpireClientOptions) {",
		"  const base = options.baseUrl.replace(/\\/+$/, '') + (options.prefix ? '/' + options.prefix.replace(/^\\/+|\\/+$/g, '') : '');",
		"  const defaultHeaders = options.headers ?? {};",
		"",
		"  async function request<T>(method: string, path: string, init?: { query?: Record<string, unknown>; body?: unknown; headers?: Record<string, string> }): Promise<T> {",
		"    let url = base + path;",
		"    if (init?.query) {",
		"      const qs = new URLSearchParams();",
		"      for (const [k, v] of Object.entries(init.query)) {",
		"        if (v !== undefined && v !== null) qs.set(k, String(v));",
		"      }",
		"      const s = qs.toString();",
		"      if (s) url += '?' + s;",
		"    }",
		"    const res = await fetch(url, {",
		"      method,",
		"      headers: {",
		"        ...(init?.body !== undefined ? { 'content-type': 'application/json' } : {}),",
		"        ...defaultHeaders,",
		"        ...(init?.headers ?? {}),",
		"      },",
		"      ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),",
		"    });",
		"    if (!res.ok) {",
		"      const errBody = await res.text();",
		"      throw new Error(`HTTP ${res.status}: ${errBody}`);",
		"    }",
		"    if (res.status === 204) return undefined as T;",
		"    return (await res.json()) as T;",
		"  }",
		"",
		"  return {",
	}

	for _, comp := range a.OrderedComponents {
		if comp.Kind != "controller" {
			continue
		}
		ns := toVarName(strings.TrimSuffix(comp.ClassName, "Controller"))
		lines = append(lines, fmt.Sprintf("    %s: {", ns))
		for _, r := range comp.Routes {
			var argFields []string
			hasParams := false
			hasQuery := false
			hasBody := false

			for _, p := range r.Params {
				switch p.Source {
				case "params":
					hasParams = true
					argFields = append(argFields, fmt.Sprintf("params: %s", formatTypeExpr(a.TypeRegistry, p.TypeExpr, 0)))
				case "query":
					hasQuery = true
					argFields = append(argFields, fmt.Sprintf("query?: %s", formatTypeExpr(a.TypeRegistry, p.TypeExpr, 0)))
				case "body":
					hasBody = true
					argFields = append(argFields, fmt.Sprintf("body: %s", formatTypeExpr(a.TypeRegistry, p.TypeExpr, 0)))
				}
			}
			argFields = append(argFields, "headers?: Record<string, string>")

			requiredArgs := hasParams || hasBody
			paramSig := fmt.Sprintf("input: { %s }", strings.Join(argFields, "; "))
			if !requiredArgs {
				paramSig += " = {}"
			}

			retTs := formatTypeExpr(a.TypeRegistry, r.ReturnType, 0)
			if retTs == "unknown" {
				retTs = "unknown"
			}

			// Build interpolated path expression
			pathExpr := mustJSON(r.Path)
			if hasParams {
				tmpl := pathParamRegex.ReplaceAllString(r.Path, `${encodeURIComponent(String(input.params.$1))}`)
				pathExpr = "`" + tmpl + "`"
			}

			initParts := []string{"headers: input.headers"}
			if hasQuery {
				initParts = append(initParts, "query: input.query as Record<string, unknown> | undefined")
			}
			if hasBody {
				initParts = append(initParts, "body: input.body")
			}

			lines = append(lines, fmt.Sprintf(
				"      %s(%s): Promise<%s> { return request<%s>(%s, %s, { %s }); },",
				r.ActionName, paramSig, retTs, retTs, mustJSON(r.Method), pathExpr, strings.Join(initParts, ", "),
			))
		}
		lines = append(lines, "    },")
	}

	lines = append(lines, "  };", "}", "")
	return strings.Join(lines, "\n")
}

func emitApplicationCode(a *AnalysisResult, outFilePath string) (string, string, string, error) {
	outDir := filepath.Dir(outFilePath)
	openAPISpec := buildOpenAPISpec(a)
	openAPIBytes, err := json.MarshalIndent(openAPISpec, "", "  ")
	if err != nil {
		return "", "", "", err
	}

	var lines []string
	lines = append(lines,
		"// ============================================================================",
		"// AUTO-GENERATED BY @spire-ts/compiler-go (Native Go AOT Engine)",
		"// Zero reflect-metadata. Static AOT DI graph, Guards, Interceptors, AOP & OpenAPI.",
		"// ============================================================================",
		"",
	)

	coreImports := []string{"SpireContainer", "ValidationError", "type ValidationIssue"}
	if a.UsesTransactional {
		coreImports = append(coreImports, "invokeTransactional", "type TransactionManager")
	}
	if a.UsesRateLimit || a.ExternalTokens["RateLimiterAdapter"] {
		coreImports = append(coreImports, "invokeRateLimited", "defaultRateLimiter", "type RateLimiterAdapter")
	}
	if a.UsesCacheable || a.ExternalTokens["CacheAdapter"] || a.ExternalTokens["InMemoryCacheAdapter"] {
		coreImports = append(coreImports, "invokeCacheable", "InMemoryCacheAdapter", "type CacheAdapter")
	}
	if a.ExternalTokens["SpireLogger"] {
		coreImports = append(coreImports, "SpireLogger")
	}
	lines = append(lines, fmt.Sprintf("import { %s } from '@spire-ts/core';", strings.Join(coreImports, ", ")))
	lines = append(lines, "import { createSpireApp, type SpireApp, type SpireAppOptions, type RouteDefinition } from '@spire-ts/http';")

	if a.ExternalTokens["ConfigService"] {
		lines = append(lines, "import { ConfigService } from '@spire-ts/config';")
	}
	if a.UsesQueues || a.UsesCron || a.ExternalTokens["QueueDriver"] || a.ExternalTokens["InMemoryQueueDriver"] || a.ExternalTokens["CronScheduler"] {
		var qImports []string
		if a.UsesQueues || a.ExternalTokens["QueueDriver"] || a.ExternalTokens["InMemoryQueueDriver"] {
			qImports = append(qImports, "InMemoryQueueDriver", "type QueueDriver")
		}
		if a.UsesCron || a.ExternalTokens["CronScheduler"] {
			qImports = append(qImports, "CronScheduler")
		}
		lines = append(lines, fmt.Sprintf("import { %s } from '@spire-ts/queues';", strings.Join(qImports, ", ")))
	}
	if a.UsesWs || a.ExternalTokens["RealtimeHub"] {
		lines = append(lines, "import { RealtimeHub } from '@spire-ts/ws';")
	}
	if a.ExternalTokens["StorageAdapter"] {
		lines = append(lines, "import type { StorageAdapter } from '@spire-ts/storage';")
	}
	if a.ExternalTokens["JwtService"] {
		lines = append(lines, "import type { JwtService } from '@spire-ts/auth';")
	}
	if a.UsesNative {
		lines = append(lines,
			"import { loadWasmService } from '@spire-ts/polyglot';",
			"import { resolve } from 'node:path';",
			"import { fileURLToPath } from 'node:url';",
		)
	}

	for _, comp := range a.OrderedComponents {
		imp := toImportPath(outDir, comp.FilePath)
		if comp.Kind == "native" {
			lines = append(lines, fmt.Sprintf("import type { %s } from %s;", comp.ClassName, mustJSON(imp)))
		} else {
			lines = append(lines, fmt.Sprintf("import { %s } from %s;", comp.ClassName, mustJSON(imp)))
		}
	}
	lines = append(lines, "")

	var validatorBlocks []string
	var routeEntries []string

	for _, comp := range a.OrderedComponents {
		if comp.Kind != "controller" {
			continue
		}
		ctrlVar := toVarName(comp.ClassName)
		for _, route := range comp.Routes {
			var handlerBody []string
			var callArgs []string

			for i, p := range route.Params {
				valFn := fmt.Sprintf("validate_%s_%s_%s_%d", comp.ClassName, route.ActionName, p.Source, i)
				switch p.Source {
				case "body":
					if p.Artifacts != nil {
						validatorBlocks = append(validatorBlocks, emitValidatorFn(valFn, "rawBody", p.Artifacts.ValidatorStatements))
					}
					handlerBody = append(handlerBody, "        const rawBody = await ctx.readBody();")
					if p.Artifacts != nil {
						handlerBody = append(handlerBody, fmt.Sprintf("        %s(rawBody);", valFn))
					}
					callArgs = append(callArgs, "rawBody as never")
				case "params":
					if p.Artifacts != nil {
						validatorBlocks = append(validatorBlocks, emitValidatorFn(valFn, "coercedParams", p.Artifacts.ValidatorStatements))
					}
					for _, cl := range strings.Split(emitCoercionSnippet("ctx.params", "coercedParams", p.Coercions, false), "\n") {
						handlerBody = append(handlerBody, "        "+cl)
					}
					if p.Artifacts != nil {
						handlerBody = append(handlerBody, fmt.Sprintf("        %s(coercedParams);", valFn))
					}
					callArgs = append(callArgs, "coercedParams as never")
				case "query":
					if p.Artifacts != nil {
						validatorBlocks = append(validatorBlocks, emitValidatorFn(valFn, "coercedQuery", p.Artifacts.ValidatorStatements))
					}
					for _, cl := range strings.Split(emitCoercionSnippet("ctx.query", "coercedQuery", p.Coercions, true), "\n") {
						handlerBody = append(handlerBody, "        "+cl)
					}
					if p.Artifacts != nil {
						handlerBody = append(handlerBody, fmt.Sprintf("        %s(coercedQuery);", valFn))
					}
					callArgs = append(callArgs, "coercedQuery as never")
				case "headers":
					callArgs = append(callArgs, "ctx.headers as never")
				case "rawBody":
					handlerBody = append(handlerBody, "        const rawBuf = await ctx.readRawBody();")
					callArgs = append(callArgs, "rawBuf")
				case "context":
					callArgs = append(callArgs, "ctx.executionContext")
				case "currentUser":
					callArgs = append(callArgs, "ctx.executionContext.state.get('user') as never")
				case "request":
					callArgs = append(callArgs, "ctx.request")
				}
			}

			handlerBody = append(handlerBody, fmt.Sprintf("        return %s.%s(%s);", ctrlVar, route.ActionName, strings.Join(callArgs, ", ")))

			var extraFields []string
			if route.StatusCode > 0 {
				extraFields = append(extraFields, fmt.Sprintf("      statusCode: %d,", route.StatusCode))
			}
			if len(route.Metadata) > 0 {
				extraFields = append(extraFields, fmt.Sprintf("      metadata: %s,", mustJSON(route.Metadata)))
			}
			if len(route.Guards) > 0 {
				var gv []string
				for _, g := range route.Guards {
					gv = append(gv, toVarName(g))
				}
				extraFields = append(extraFields, fmt.Sprintf("      guards: [%s],", strings.Join(gv, ", ")))
			}
			if len(route.Interceptors) > 0 {
				var iv []string
				for _, ic := range route.Interceptors {
					iv = append(iv, toVarName(ic))
				}
				extraFields = append(extraFields, fmt.Sprintf("      interceptors: [%s],", strings.Join(iv, ", ")))
			}

			entryLines := []string{
				"    {",
				fmt.Sprintf("      method: %s,", mustJSON(route.Method)),
				fmt.Sprintf("      path: %s,", mustJSON(route.Path)),
				fmt.Sprintf("      controller: %s,", mustJSON(comp.ClassName)),
				fmt.Sprintf("      action: %s,", mustJSON(route.ActionName)),
			}
			entryLines = append(entryLines, extraFields...)
			entryLines = append(entryLines,
				"      async handler(ctx) {",
				strings.Join(handlerBody, "\n"),
				"      },",
				"    },",
			)
			routeEntries = append(routeEntries, strings.Join(entryLines, "\n"))
		}
	}

	for _, b := range validatorBlocks {
		lines = append(lines, b, "")
	}

	lines = append(lines, fmt.Sprintf("export const OPENAPI_SPEC = %s as const;", string(openAPIBytes)), "")

	needsTx := a.UsesTransactional || a.ExternalTokens["TransactionManager"] || a.ExternalTokens["SqliteTransactionManager"]
	needsConfig := a.ExternalTokens["ConfigService"]
	needsLogger := a.ExternalTokens["SpireLogger"]
	needsCache := a.UsesCacheable || a.ExternalTokens["CacheAdapter"] || a.ExternalTokens["InMemoryCacheAdapter"]
	needsRateLimiter := a.UsesRateLimit || a.ExternalTokens["RateLimiterAdapter"]
	needsStorage := a.ExternalTokens["StorageAdapter"]
	needsJwt := a.ExternalTokens["JwtService"]
	needsQueues := a.UsesQueues || a.ExternalTokens["QueueDriver"] || a.ExternalTokens["InMemoryQueueDriver"]
	needsCron := a.UsesCron || a.ExternalTokens["CronScheduler"]
	needsWs := a.UsesWs || a.ExternalTokens["RealtimeHub"]
	needsCustom := len(a.CustomProviders) > 0

	lines = append(lines, "export interface CreateAppOptions {")
	if needsTx {
		lines = append(lines, "  txManager: TransactionManager;")
	}
	if needsConfig {
		lines = append(lines, "  config?: ConfigService;")
	}
	if needsLogger {
		lines = append(lines, "  logger?: SpireLogger;")
	}
	if needsCache {
		lines = append(lines, "  cache?: CacheAdapter;")
	}
	if needsRateLimiter {
		lines = append(lines, "  rateLimiter?: RateLimiterAdapter;")
	}
	if needsStorage {
		lines = append(lines, "  storage: StorageAdapter;")
	}
	if needsJwt {
		lines = append(lines, "  jwt: JwtService;")
	}
	if needsQueues {
		lines = append(lines, "  queueDriver?: QueueDriver;")
	}
	if needsCron {
		lines = append(lines, "  cronScheduler?: CronScheduler;")
	}
	if needsWs {
		lines = append(lines, "  realtimeHub?: RealtimeHub;")
	}
	if needsCustom {
		var pFields []string
		for _, cp := range a.CustomProviders {
			pFields = append(pFields, fmt.Sprintf("%s: unknown", cp))
		}
		lines = append(lines, fmt.Sprintf("  providers: { %s };", strings.Join(pFields, "; ")))
	}
	if a.UsesNative {
		lines = append(lines, "  projectRoot?: string;")
	}
	lines = append(lines, "  http?: SpireAppOptions;")
	lines = append(lines, "}", "")

	paramSig := "options: CreateAppOptions = {}"
	if needsTx || needsCustom || needsStorage || needsJwt {
		paramSig = "options: CreateAppOptions"
	}

	lines = append(lines, fmt.Sprintf("export function createApp(%s): SpireApp {", paramSig))
	lines = append(lines, "  const container = new SpireContainer();")

	if needsTx {
		lines = append(lines,
			"  const { txManager } = options;",
			"  container.register(['TransactionManager', 'SqliteTransactionManager'], txManager);",
		)
	}
	if needsConfig {
		lines = append(lines,
			"  const configService = options.config ?? new ConfigService();",
			"  container.register(['ConfigService'], configService);",
		)
	}
	if needsLogger {
		lines = append(lines,
			"  const spireLogger = options.logger ?? new SpireLogger('App');",
			"  container.register(['SpireLogger'], spireLogger);",
		)
	}
	if needsCache {
		lines = append(lines,
			"  const cacheAdapter = options.cache ?? new InMemoryCacheAdapter();",
			"  container.register(['CacheAdapter', 'InMemoryCacheAdapter'], cacheAdapter);",
		)
	}
	if needsRateLimiter {
		lines = append(lines,
			"  const rateLimiter = options.rateLimiter ?? defaultRateLimiter;",
			"  container.register(['RateLimiterAdapter'], rateLimiter);",
		)
	}
	if needsStorage {
		lines = append(lines,
			"  const storageAdapter = options.storage;",
			"  container.register(['StorageAdapter'], storageAdapter);",
		)
	}
	if needsJwt {
		lines = append(lines,
			"  const jwtService = options.jwt;",
			"  container.register(['JwtService'], jwtService);",
		)
	}
	if needsQueues {
		lines = append(lines,
			"  const queueDriver = options.queueDriver ?? new InMemoryQueueDriver();",
			"  container.register(['QueueDriver', 'InMemoryQueueDriver'], queueDriver);",
		)
	}
	if needsCron {
		lines = append(lines,
			"  const cronScheduler = options.cronScheduler ?? new CronScheduler();",
			"  container.register(['CronScheduler'], cronScheduler);",
		)
	}
	if needsWs {
		lines = append(lines,
			"  const realtimeHub = options.realtimeHub ?? new RealtimeHub();",
			"  container.register(['RealtimeHub'], realtimeHub);",
		)
	}
	if needsCustom {
		for _, cp := range a.CustomProviders {
			lines = append(lines, fmt.Sprintf("  container.register([%s], options.providers.%s);", mustJSON(cp), cp))
		}
	}
	if a.UsesNative {
		relToRoot, _ := filepath.Rel(outDir, a.ProjectRoot)
		relToRoot = filepath.ToSlash(relToRoot)
		lines = append(lines, fmt.Sprintf(
			"  const baseDir = options.projectRoot ?? resolve(fileURLToPath(new URL('.', import.meta.url)), %s);",
			mustJSON(relToRoot),
		))
	}

	lines = append(lines, "", "  // Topologically sorted AOT instantiation (0 runtime reflection)")

	for _, comp := range a.OrderedComponents {
		varName := toVarName(comp.ClassName)
		tokensJSON := mustJSON(comp.Provides)
		if comp.Kind == "native" {
			lines = append(lines, fmt.Sprintf(
				"  const %s = container.register(%s, loadWasmService<%s>(%s, baseDir));",
				varName, tokensJSON, comp.ClassName, mustJSON(comp.WasmPath),
			))
		} else {
			var argExprs []string
			for _, depToken := range comp.DependsOn {
				if depComp, ok := a.ProviderMap[depToken]; ok {
					argExprs = append(argExprs, toVarName(depComp.ClassName))
				} else if depToken == "TransactionManager" || depToken == "SqliteTransactionManager" {
					argExprs = append(argExprs, "txManager as never")
				} else if depToken == "ConfigService" {
					argExprs = append(argExprs, "configService")
				} else if depToken == "SpireLogger" {
					argExprs = append(argExprs, "spireLogger")
				} else if depToken == "CacheAdapter" || depToken == "InMemoryCacheAdapter" {
					argExprs = append(argExprs, "cacheAdapter as never")
				} else if depToken == "RateLimiterAdapter" {
					argExprs = append(argExprs, "rateLimiter")
				} else if depToken == "StorageAdapter" {
					argExprs = append(argExprs, "storageAdapter")
				} else if depToken == "JwtService" {
					argExprs = append(argExprs, "jwtService")
				} else if depToken == "QueueDriver" || depToken == "InMemoryQueueDriver" {
					argExprs = append(argExprs, "queueDriver as never")
				} else if depToken == "CronScheduler" {
					argExprs = append(argExprs, "cronScheduler")
				} else if depToken == "RealtimeHub" {
					argExprs = append(argExprs, "realtimeHub")
				} else {
					argExprs = append(argExprs, fmt.Sprintf("container.get(%s) as never", mustJSON(depToken)))
				}
			}
			lines = append(lines, fmt.Sprintf(
				"  const %s = container.register(%s, new %s(%s));",
				varName, tokensJSON, comp.ClassName, strings.Join(argExprs, ", "),
			))
		}
		if len(comp.AopMethods) > 0 {
			lines = append(lines, emitAopWrapping(comp, varName)...)
		}
		if comp.Kind == "processor" {
			for _, jh := range comp.JobHandlers {
				lines = append(lines, fmt.Sprintf(
					"  queueDriver.registerProcessor(%s, %s, (job) => %s.%s(job as never));",
					mustJSON(comp.QueueName), mustJSON(jh.JobName), varName, jh.MethodName,
				))
			}
		}
		if comp.Kind == "gateway" {
			for _, wh := range comp.WsHandlers {
				lines = append(lines, fmt.Sprintf(
					"  realtimeHub.registerHandler(%s, (client, payload) => %s.%s(client as never, payload as never));",
					mustJSON(wh.EventName), varName, wh.MethodName,
				))
			}
		}
		if len(comp.CronHandlers) > 0 {
			for _, ch := range comp.CronHandlers {
				lines = append(lines, fmt.Sprintf(
					"  cronScheduler.schedule(%s, %s, () => %s.%s());",
					mustJSON(comp.ClassName+"."+ch.MethodName), mustJSON(ch.Expression), varName, ch.MethodName,
				))
			}
		}
	}

	var graphNodes []map[string]any
	for _, c := range a.OrderedComponents {
		node := map[string]any{
			"id":        c.ID,
			"kind":      c.Kind,
			"provides":  c.Provides,
			"dependsOn": c.DependsOn,
			"file":      c.RelativePath,
		}
		if len(c.AopMethods) > 0 {
			var aops []map[string]any
			for _, m := range c.AopMethods {
				var names []string
				for _, asp := range m.Aspects {
					names = append(names, asp.Kind)
				}
				aops = append(aops, map[string]any{"method": m.MethodName, "aspects": names})
			}
			node["aop"] = aops
		}
		graphNodes = append(graphNodes, node)
	}
	nodesBytes, _ := json.MarshalIndent(graphNodes, "    ", "  ")

	lines = append(lines,
		"",
		"  container.setGraph({",
		"    framework: 'spirejs',",
		"    version: '0.3.0',",
		fmt.Sprintf("    nodes: %s,", string(nodesBytes)),
		"  });",
		"",
		"  const routes: RouteDefinition[] = [",
	)
	lines = append(lines, routeEntries...)
	lines = append(lines,
		"  ];",
		"",
		"  return createSpireApp({ container, routes, openApiSpec: OPENAPI_SPEC, options: options.http });",
		"}",
		"",
	)

	clientTS := emitClientSDK(a)
	return strings.Join(lines, "\n"), string(openAPIBytes) + "\n", clientTS, nil
}
