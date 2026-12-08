package main

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
)

type AspectMeta struct {
	Kind     string // "transactional" | "rateLimit" | "cacheable"
	Max      int
	WindowMs int
	TtlMs    int
	Key      string
}

type MethodAopMeta struct {
	MethodName string
	Aspects    []AspectMeta
}

type CoercionMeta struct {
	Prop     string
	Kind     string // "number" | "boolean"
	Optional bool
}

type OpenAPIParam struct {
	Name     string         `json:"name"`
	In       string         `json:"in"`
	Required bool           `json:"required"`
	Schema   map[string]any `json:"schema"`
}

type RouteParamMeta struct {
	Name          string
	Source        string // "body" | "params" | "query" | "headers" | "request" | "rawBody" | "context"
	TypeExpr      *TypeExpr
	Artifacts     *GeneratedTypeArtifacts
	Coercions     []CoercionMeta
	OpenAPIParams []OpenAPIParam
}

type RouteMeta struct {
	Method         string
	Path           string
	ActionName     string
	StatusCode     int
	Metadata       map[string]any
	Params         []RouteParamMeta
	Guards         []string
	Interceptors   []string
	ReturnType     *TypeExpr
	ResponseSchema map[string]any
}

type JobHandlerMeta struct {
	JobName    string
	MethodName string
}

type WsHandlerMeta struct {
	EventName  string
	MethodName string
}

type CronHandlerMeta struct {
	Expression string
	MethodName string
}

type ComponentMeta struct {
	ID             string
	ClassName      string
	Kind           string // "service" | "repository" | "controller" | "native" | "guard" | "interceptor" | "gateway" | "processor"
	FilePath       string
	RelativePath   string
	Provides       []string
	DependsOn      []string
	RoutePrefix    string
	ClassMeta      map[string]any
	ClassGuards    []string
	ClassIntercept []string
	Routes         []RouteMeta
	AopMethods     []MethodAopMeta
	WasmPath       string
	QueueName      string
	JobHandlers    []JobHandlerMeta
	WsHandlers     []WsHandlerMeta
	CronHandlers   []CronHandlerMeta
}

type AnalysisResult struct {
	ProjectRoot       string
	Components        []*ComponentMeta
	OrderedComponents []*ComponentMeta
	ProviderMap       map[string]*ComponentMeta
	UsesTransactional bool
	UsesRateLimit     bool
	UsesCacheable     bool
	UsesNative        bool
	UsesQueues        bool
	UsesCron          bool
	UsesWs            bool
	ExternalTokens    map[string]bool
	CustomProviders   []string
	TypeRegistry      *TypeRegistry
}

var httpDecorators = map[string]string{
	"Get":    "GET",
	"Post":   "POST",
	"Put":    "PUT",
	"Patch":  "PATCH",
	"Delete": "DELETE",
}

var externalInfraTokens = map[string]bool{
	"TransactionManager":       true,
	"SqliteTransactionManager": true,
	"ConfigService":            true,
	"SpireLogger":             true,
	"CacheAdapter":             true,
	"InMemoryCacheAdapter":     true,
	"RateLimiterAdapter":       true,
	"StorageAdapter":           true,
	"JwtService":               true,
	"QueueDriver":              true,
	"InMemoryQueueDriver":      true,
	"CronScheduler":            true,
	"RealtimeHub":              true,
}

type spireConfigFile struct {
	ExternalProviders []string `json:"externalProviders"`
}

func loadExternalProviders(projectRoot string) map[string]bool {
	out := make(map[string]bool)
	cfgPath := filepath.Join(projectRoot, "spire.json")
	raw, err := os.ReadFile(cfgPath)
	if err != nil {
		return out
	}
	var cfg spireConfigFile
	if err := json.Unmarshal(raw, &cfg); err == nil {
		for _, p := range cfg.ExternalProviders {
			if p != "" {
				out[p] = true
			}
		}
	}
	return out
}

func joinURLPaths(prefix, sub string) string {
	a := strings.Trim(prefix, "/")
	b := strings.Trim(sub, "/")
	switch {
	case a != "" && b != "":
		return "/" + a + "/" + b
	case a != "":
		return "/" + a
	case b != "":
		return "/" + b
	default:
		return "/"
	}
}

func collectTSFiles(projectRoot string) ([]string, error) {
	srcDir := filepath.Join(projectRoot, "src")
	if _, err := os.Stat(srcDir); err != nil {
		srcDir = projectRoot
	}
	var files []string
	err := filepath.WalkDir(srcDir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			name := d.Name()
			if name == "node_modules" || name == "dist" || name == "generated" || name == "target" || name == ".git" {
				return filepath.SkipDir
			}
			return nil
		}
		if strings.HasSuffix(path, ".ts") && !strings.HasSuffix(path, ".gen.ts") && !strings.HasSuffix(path, ".d.ts") {
			files = append(files, path)
		}
		return nil
	})
	sort.Strings(files)
	return files, err
}

func analyzeProject(projectRoot string) (*AnalysisResult, error) {
	files, err := collectTSFiles(projectRoot)
	if err != nil {
		return nil, err
	}

	parsed := make([]*FileAST, len(files))
	parseErrs := make([]error, len(files))
	var wg sync.WaitGroup
	for i, f := range files {
		wg.Add(1)
		go func(idx int, filePath string) {
			defer wg.Done()
			raw, rerr := os.ReadFile(filePath)
			if rerr != nil {
				parseErrs[idx] = rerr
				return
			}
			parsed[idx] = parseFile(filePath, string(raw))
		}(i, f)
	}
	wg.Wait()

	for _, pe := range parseErrs {
		if pe != nil {
			return nil, pe
		}
	}

	reg := &TypeRegistry{Types: make(map[string]*TypeExpr)}
	for _, ast := range parsed {
		for k, v := range ast.Interfaces {
			reg.Types[k] = v
		}
		for k, v := range ast.TypeAliases {
			reg.Types[k] = v
		}
	}

	var components []*ComponentMeta
	for _, ast := range parsed {
		for _, cls := range ast.Classes {
			comp, cerr := analyzeClass(ast.FilePath, projectRoot, cls, reg)
			if cerr != nil {
				return nil, cerr
			}
			if comp != nil {
				components = append(components, comp)
			}
		}
	}

	providerMap := make(map[string]*ComponentMeta)
	for _, comp := range components {
		for _, token := range comp.Provides {
			if existing, ok := providerMap[token]; ok && existing.ID != comp.ID {
				return nil, fmt.Errorf(
					"[SpireJS Go Compiler Error] Ambiguous DI provider for token %q: both %s (%s) and %s (%s) provide it",
					token, existing.ClassName, existing.RelativePath, comp.ClassName, comp.RelativePath,
				)
			}
			providerMap[token] = comp
		}
	}

	visited := make(map[string]bool)
	visiting := make(map[string]bool)
	var ordered []*ComponentMeta
	externalTokens := make(map[string]bool)
	declaredCustom := loadExternalProviders(projectRoot)
	usedCustomSet := make(map[string]bool)

	var visit func(comp *ComponentMeta, stack []string) error
	visit = func(comp *ComponentMeta, stack []string) error {
		if visited[comp.ID] {
			return nil
		}
		if visiting[comp.ID] {
			cycleStart := 0
			for i, s := range stack {
				if s == comp.ID {
					cycleStart = i
					break
				}
			}
			cycle := append(append([]string{}, stack[cycleStart:]...), comp.ID)
			return fmt.Errorf("[SpireJS Go Compiler Error] Circular dependency detected: %s", strings.Join(cycle, " -> "))
		}

		visiting[comp.ID] = true

		// Resolve constructor deps + route/class guards & interceptors so they instantiate BEFORE controllers!
		allDeps := append([]string{}, comp.DependsOn...)
		allDeps = append(allDeps, comp.ClassGuards...)
		allDeps = append(allDeps, comp.ClassIntercept...)
		for _, r := range comp.Routes {
			allDeps = append(allDeps, r.Guards...)
			allDeps = append(allDeps, r.Interceptors...)
		}

		for _, depToken := range allDeps {
			depComp, ok := providerMap[depToken]
			if !ok {
				if externalInfraTokens[depToken] {
					externalTokens[depToken] = true
					continue
				}
				if declaredCustom[depToken] {
					usedCustomSet[depToken] = true
					continue
				}
				return fmt.Errorf(
					"[SpireJS Go Compiler Error] Unresolved dependency %q required by %s (%s)",
					depToken, comp.ClassName, comp.RelativePath,
				)
			}
			if err := visit(depComp, append(stack, comp.ID)); err != nil {
				return err
			}
		}

		visiting[comp.ID] = false
		visited[comp.ID] = true
		ordered = append(ordered, comp)
		return nil
	}

	for _, comp := range components {
		if err := visit(comp, nil); err != nil {
			return nil, err
		}
	}

	var customProviders []string
	for k := range usedCustomSet {
		customProviders = append(customProviders, k)
	}
	sort.Strings(customProviders)

	res := &AnalysisResult{
		ProjectRoot:       projectRoot,
		Components:        components,
		OrderedComponents: ordered,
		ProviderMap:       providerMap,
		ExternalTokens:    externalTokens,
		CustomProviders:   customProviders,
		TypeRegistry:      reg,
	}

	for _, c := range ordered {
		if c.Kind == "native" {
			res.UsesNative = true
		}
		if c.Kind == "processor" && len(c.JobHandlers) > 0 {
			res.UsesQueues = true
			res.ExternalTokens["QueueDriver"] = true
		}
		if c.Kind == "gateway" && len(c.WsHandlers) > 0 {
			res.UsesWs = true
			res.ExternalTokens["RealtimeHub"] = true
		}
		if len(c.CronHandlers) > 0 {
			res.UsesCron = true
			res.ExternalTokens["CronScheduler"] = true
		}
		for _, m := range c.AopMethods {
			for _, a := range m.Aspects {
				if a.Kind == "transactional" {
					res.UsesTransactional = true
					res.ExternalTokens["TransactionManager"] = true
				}
				if a.Kind == "rateLimit" {
					res.UsesRateLimit = true
				}
				if a.Kind == "cacheable" {
					res.UsesCacheable = true
					res.ExternalTokens["CacheAdapter"] = true
				}
			}
		}
	}

	return res, nil
}

func analyzeClass(filePath, projectRoot string, cls ClassAST, reg *TypeRegistry) (*ComponentMeta, error) {
	var kind, routePrefix, explicitToken, wasmPath, queueName string
	var classGuards, classIntercept []string
	classMeta := make(map[string]any)

	for _, dec := range cls.Decorators {
		switch dec.Name {
		case "Controller":
			kind = "controller"
			if len(dec.StringArgs) > 0 {
				routePrefix = dec.StringArgs[0]
			}
		case "Repository":
			kind = "repository"
			if t, ok := dec.ObjProps["token"].(string); ok {
				explicitToken = t
			}
		case "Service":
			kind = "service"
			if t, ok := dec.ObjProps["token"].(string); ok {
				explicitToken = t
			}
		case "Guard":
			kind = "guard"
		case "Interceptor":
			kind = "interceptor"
		case "WebSocketGateway":
			kind = "gateway"
		case "Processor":
			kind = "processor"
			if len(dec.StringArgs) > 0 {
				queueName = dec.StringArgs[0]
			}
		case "NativeService":
			kind = "native"
			w, ok := dec.ObjProps["wasm"].(string)
			if !ok || w == "" {
				return nil, fmt.Errorf("[SpireJS Go Compiler Error] @NativeService on %s requires { wasm: \"<path>\" }", cls.Name)
			}
			wasmPath = w
		case "UseGuards":
			classGuards = append(classGuards, dec.IdentArgs...)
		case "UseInterceptors":
			classIntercept = append(classIntercept, dec.IdentArgs...)
		case "Meta":
			for k, v := range dec.ObjProps {
				classMeta[k] = v
			}
		}
	}

	if kind == "" {
		return nil, nil
	}

	relPath, _ := filepath.Rel(projectRoot, filePath)
	relPath = filepath.ToSlash(relPath)

	seen := map[string]bool{cls.Name: true}
	provides := []string{cls.Name}
	if explicitToken != "" && !seen[explicitToken] {
		seen[explicitToken] = true
		provides = append(provides, explicitToken)
	}
	// Skip framework utility interfaces that multiple classes share (e.g. LifecycleAware, CanActivate, SpireInterceptor)
	ignoredInterfaces := map[string]bool{
		"LifecycleAware":    true,
		"CanActivate":       true,
		"SpireInterceptor": true,
	}
	for _, iface := range cls.Implements {
		if iface != "" && !seen[iface] && !ignoredInterfaces[iface] {
			seen[iface] = true
			provides = append(provides, iface)
		}
	}

	dependsOn := []string{}
	if kind != "native" {
		for _, p := range cls.CtorParams {
			if p.Type == nil || p.Type.Kind != TypeNamed || p.Type.Name == "" {
				return nil, fmt.Errorf("[SpireJS Go Compiler Error] Constructor param %q of %s (%s) must have an explicit type annotation", p.Name, cls.Name, relPath)
			}
			dependsOn = append(dependsOn, p.Type.Name)
		}
	}

	var aopMethods []MethodAopMeta
	var routes []RouteMeta
	var jobHandlers []JobHandlerMeta
	var wsHandlers []WsHandlerMeta
	var cronHandlers []CronHandlerMeta

	for _, m := range cls.Methods {
		var aspects []AspectMeta
		var methodGuards []string
		var methodInterceptors []string
		methodMeta := make(map[string]any)
		statusCode := 0

		for _, dec := range m.Decorators {
			switch dec.Name {
			case "HttpCode":
				if len(dec.NumberArgs) > 0 {
					statusCode = int(dec.NumberArgs[0])
				}
			case "Meta":
				for k, v := range dec.ObjProps {
					methodMeta[k] = v
				}
			case "Transactional":
				aspects = append(aspects, AspectMeta{Kind: "transactional"})
			case "RateLimit":
				maxVal := 60
				winVal := 60000
				keyVal := cls.Name + "." + m.Name
				if f, ok := dec.ObjProps["max"].(float64); ok {
					maxVal = int(f)
				}
				if f, ok := dec.ObjProps["windowMs"].(float64); ok {
					winVal = int(f)
				}
				if s, ok := dec.ObjProps["key"].(string); ok {
					keyVal = s
				}
				aspects = append(aspects, AspectMeta{Kind: "rateLimit", Max: maxVal, WindowMs: winVal, Key: keyVal})
			case "Cacheable":
				ttlVal := 60000
				keyVal := cls.Name + "." + m.Name
				if f, ok := dec.ObjProps["ttlMs"].(float64); ok {
					ttlVal = int(f)
				}
				if s, ok := dec.ObjProps["key"].(string); ok {
					keyVal = s
				}
				aspects = append(aspects, AspectMeta{Kind: "cacheable", TtlMs: ttlVal, Key: keyVal})
			case "UseGuards":
				methodGuards = append(methodGuards, dec.IdentArgs...)
			case "UseInterceptors":
				methodInterceptors = append(methodInterceptors, dec.IdentArgs...)
			case "Job":
				jn := "*"
				if len(dec.StringArgs) > 0 {
					jn = dec.StringArgs[0]
				}
				jobHandlers = append(jobHandlers, JobHandlerMeta{JobName: jn, MethodName: m.Name})
			case "SubscribeMessage":
				if len(dec.StringArgs) > 0 {
					wsHandlers = append(wsHandlers, WsHandlerMeta{EventName: dec.StringArgs[0], MethodName: m.Name})
				}
			case "Cron":
				if len(dec.StringArgs) > 0 {
					cronHandlers = append(cronHandlers, CronHandlerMeta{Expression: dec.StringArgs[0], MethodName: m.Name})
				}
			}
		}

		if len(aspects) > 0 {
			aopMethods = append(aopMethods, MethodAopMeta{MethodName: m.Name, Aspects: aspects})
		}

		if kind != "controller" {
			continue
		}

		for _, dec := range m.Decorators {
			httpMethod, ok := httpDecorators[dec.Name]
			if !ok {
				continue
			}
			subPath := ""
			if len(dec.StringArgs) > 0 {
				subPath = dec.StringArgs[0]
			}
			fullPath := joinURLPaths(routePrefix, subPath)

			var routeParams []RouteParamMeta
			for _, p := range m.Params {
				if p.Type == nil || p.Type.Kind != TypeNamed {
					return nil, fmt.Errorf("[SpireJS Go Compiler Error] Route param %q in %s.%s must use Body<T>, Params<T>, Query<T>, Headers<T>, RawBody, Context, or Request", p.Name, cls.Name, m.Name)
				}
				switch p.Type.Name {
				case "Body":
					if len(p.Type.Args) == 1 {
						art := reg.generateTypeArtifacts(p.Type.Args[0], "rawBody", `''`, 0)
						routeParams = append(routeParams, RouteParamMeta{Name: p.Name, Source: "body", TypeExpr: p.Type.Args[0], Artifacts: &art})
					}
				case "Params":
					if len(p.Type.Args) == 1 {
						coercions, oapi := extractCoercionsAndParams(reg, p.Type.Args[0], "path")
						art := reg.generateTypeArtifacts(p.Type.Args[0], "coercedParams", `''`, 0)
						routeParams = append(routeParams, RouteParamMeta{
							Name: p.Name, Source: "params", TypeExpr: p.Type.Args[0], Artifacts: &art, Coercions: coercions, OpenAPIParams: oapi,
						})
					}
				case "Query":
					if len(p.Type.Args) == 1 {
						coercions, oapi := extractCoercionsAndParams(reg, p.Type.Args[0], "query")
						art := reg.generateTypeArtifacts(p.Type.Args[0], "coercedQuery", `''`, 0)
						routeParams = append(routeParams, RouteParamMeta{
							Name: p.Name, Source: "query", TypeExpr: p.Type.Args[0], Artifacts: &art, Coercions: coercions, OpenAPIParams: oapi,
						})
					}
				case "Headers":
					routeParams = append(routeParams, RouteParamMeta{Name: p.Name, Source: "headers"})
				case "RawBody":
					routeParams = append(routeParams, RouteParamMeta{Name: p.Name, Source: "rawBody"})
				case "Context":
					routeParams = append(routeParams, RouteParamMeta{Name: p.Name, Source: "context"})
				case "CurrentUser":
					routeParams = append(routeParams, RouteParamMeta{Name: p.Name, Source: "currentUser"})
				case "Request":
					routeParams = append(routeParams, RouteParamMeta{Name: p.Name, Source: "request"})
				default:
					return nil, fmt.Errorf("[SpireJS Go Compiler Error] Unsupported route param wrapper %q in %s.%s", p.Type.Name, cls.Name, m.Name)
				}
			}

			retType := m.ReturnType
			if retType != nil && retType.Kind == TypeNamed && retType.Name == "Promise" && len(retType.Args) == 1 {
				retType = retType.Args[0]
			}
			respArt := reg.generateTypeArtifacts(retType, "res", `''`, 0)

			combinedGuards := append(append([]string{}, classGuards...), methodGuards...)
			combinedInterceptors := append(append([]string{}, classIntercept...), methodInterceptors...)
			combinedMeta := make(map[string]any)
			for k, v := range classMeta {
				combinedMeta[k] = v
			}
			for k, v := range methodMeta {
				combinedMeta[k] = v
			}

			routes = append(routes, RouteMeta{
				Method:         httpMethod,
				Path:           fullPath,
				ActionName:     m.Name,
				StatusCode:     statusCode,
				Metadata:       combinedMeta,
				Params:         routeParams,
				Guards:         combinedGuards,
				Interceptors:   combinedInterceptors,
				ReturnType:     retType,
				ResponseSchema: respArt.OpenAPISchema,
			})
		}
	}

	return &ComponentMeta{
		ID:             cls.Name,
		ClassName:      cls.Name,
		Kind:           kind,
		FilePath:       filePath,
		RelativePath:   relPath,
		Provides:       provides,
		DependsOn:      dependsOn,
		RoutePrefix:    routePrefix,
		ClassGuards:    classGuards,
		ClassIntercept: classIntercept,
		Routes:         routes,
		AopMethods:     aopMethods,
		WasmPath:       wasmPath,
		QueueName:      queueName,
		JobHandlers:    jobHandlers,
		WsHandlers:     wsHandlers,
		CronHandlers:   cronHandlers,
	}, nil
}

func extractCoercionsAndParams(reg *TypeRegistry, t *TypeExpr, location string) ([]CoercionMeta, []OpenAPIParam) {
	resolved := reg.resolve(t, 0)
	if resolved == nil || resolved.Kind != TypeObject {
		return nil, nil
	}
	var coercions []CoercionMeta
	var params []OpenAPIParam

	for _, prop := range resolved.Props {
		if strings.HasPrefix(prop.Name, "__") {
			continue
		}
		eff, unionOpt := stripUndefined(reg, prop.Type)
		isOpt := prop.Optional || unionOpt
		required := location == "path" || !isOpt

		schema := map[string]any{"type": "string"}
		if eff != nil && eff.Kind == TypeNamed {
			switch eff.Name {
			case "number":
				coercions = append(coercions, CoercionMeta{Prop: prop.Name, Kind: "number", Optional: isOpt})
				schema = map[string]any{"type": "number"}
			case "boolean":
				coercions = append(coercions, CoercionMeta{Prop: prop.Name, Kind: "boolean", Optional: isOpt})
				schema = map[string]any{"type": "boolean"}
			}
		} else if eff != nil {
			schema = reg.generateTypeArtifacts(eff, "v", `''`, 0).OpenAPISchema
		}

		params = append(params, OpenAPIParam{
			Name:     prop.Name,
			In:       location,
			Required: required,
			Schema:   schema,
		})
	}
	return coercions, params
}
