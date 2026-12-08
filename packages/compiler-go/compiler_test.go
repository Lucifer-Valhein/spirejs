package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeTempProject(t *testing.T, files map[string]string) string {
	t.Helper()
	dir := t.TempDir()
	for rel, content := range files {
		full := filepath.Join(dir, rel)
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

func TestMissingDependencyFailsAtCompileTime(t *testing.T) {
	dir := writeTempProject(t, map[string]string{
		"src/app.ts": `
@Service()
export class OrderService {
  constructor(private readonly repo: IMissingRepository) {}
}
`,
	})
	_, err := analyzeProject(dir)
	if err == nil {
		t.Fatal("expected compile-time error for missing dependency, got nil")
	}
	if !strings.Contains(err.Error(), `Unresolved dependency "IMissingRepository"`) {
		t.Fatalf("unexpected error message: %v", err)
	}
}

func TestCircularDependencyFailsAtCompileTime(t *testing.T) {
	dir := writeTempProject(t, map[string]string{
		"src/cycle.ts": `
@Service()
export class ServiceA {
  constructor(private readonly b: ServiceB) {}
}
@Service()
export class ServiceB {
  constructor(private readonly a: ServiceA) {}
}
`,
	})
	_, err := analyzeProject(dir)
	if err == nil {
		t.Fatal("expected compile-time error for circular dependency, got nil")
	}
	if !strings.Contains(err.Error(), "Circular dependency detected") {
		t.Fatalf("unexpected error message: %v", err)
	}
}

func TestAmbiguousProviderFailsAtCompileTime(t *testing.T) {
	dir := writeTempProject(t, map[string]string{
		"src/dup.ts": `
export interface ICache {}
@Service()
export class RedisCache implements ICache {}
@Service()
export class MemoryCache implements ICache {}
`,
	})
	_, err := analyzeProject(dir)
	if err == nil {
		t.Fatal("expected compile-time error for duplicate provider, got nil")
	}
	if !strings.Contains(err.Error(), `Ambiguous DI provider for token "ICache"`) {
		t.Fatalf("unexpected error message: %v", err)
	}
}

func TestGuardsInterceptorsRawBodyAndRpcClientEmit(t *testing.T) {
	dir := writeTempProject(t, map[string]string{
		"src/app.ts": `
export interface PingOut { ok: boolean; }

@Guard()
export class AuthGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}
  canActivate(): boolean { return true; }
}

@Interceptor()
export class TraceInterceptor implements AetherInterceptor {
  async intercept(ctx: any, next: any) { return next(); }
}

@Controller('/hooks')
@UseInterceptors(TraceInterceptor)
export class HookController {
  @Post('/shopify')
  @UseGuards(AuthGuard)
  async receive(raw: RawBody, ctx: Context): Promise<PingOut> {
    return { ok: true };
  }
}
`,
	})
	analysis, err := analyzeProject(dir)
	if err != nil {
		t.Fatalf("unexpected analyze error: %v", err)
	}
	appGen, _, clientTS, err := emitApplicationCode(analysis, filepath.Join(dir, "src/generated/app.gen.ts"))
	if err != nil {
		t.Fatalf("unexpected emit error: %v", err)
	}
	for _, mustContain := range []string{
		"guards: [authGuard]",
		"interceptors: [traceInterceptor]",
		"await ctx.readRawBody()",
		"ctx.executionContext",
		"new ConfigService()",
	} {
		if !strings.Contains(appGen, mustContain) {
			t.Errorf("app.gen.ts missing expected snippet %q", mustContain)
		}
	}
	if !strings.Contains(clientTS, "createAetherClient") || !strings.Contains(clientTS, "receive(") {
		t.Errorf("client.gen.ts did not emit expected typed RPC method")
	}
}

func TestEnumsUtilityTypesIntersectionsAndCron(t *testing.T) {
	dir := writeTempProject(t, map[string]string{
		"src/types.ts": `
export enum ItemStatus {
  Active = 1,
  Sold = 2,
  Deleted = 8,
}

export interface BaseEntity {
  id: number;
  storeId: number;
  sku: string;
}

export interface MetaExtra {
  tags: Record<string, string>;
}

export type PatchItemInput = Partial<Omit<BaseEntity, 'id'>> & MetaExtra & { status: ItemStatus };

@Service()
export class ReconcileJob {
  @Cron('*/5 * * * *')
  async tick(): Promise<void> {}
}

@Controller('/items')
export class ItemController {
  @Patch('/:id')
  async patch(params: Params<{ id: number }>, body: Body<PatchItemInput>): Promise<Pick<BaseEntity, 'id' | 'sku'>> {
    return { id: params.id, sku: 'A' };
  }
}
`,
	})

	analysis, err := analyzeProject(dir)
	if err != nil {
		t.Fatalf("analyze failed: %v", err)
	}
	appGen, openAPI, _, err := emitApplicationCode(analysis, filepath.Join(dir, "src/generated/app.gen.ts"))
	if err != nil {
		t.Fatalf("emit failed: %v", err)
	}
	for _, must := range []string{
		"cronScheduler.schedule(\"ReconcileJob.tick\", \"*/5 * * * *\"",
		"[1,2,8].includes(",
		"Object.entries(",
		`obj_0["storeId"] !== undefined`,
		`obj_0["sku"] !== undefined`,
	} {
		if !strings.Contains(appGen, must) {
			t.Errorf("app.gen.ts missing expected snippet: %q", must)
		}
	}
	if strings.Contains(appGen, `obj_0["id"]`) && strings.Contains(appGen, "validate_ItemController_patch_body") {
		// Ensure 'id' was omitted from body validator!
		bodyIdx := strings.Index(appGen, "function validate_ItemController_patch_body")
		endIdx := strings.Index(appGen[bodyIdx:], "\n}\n")
		bodyFn := appGen[bodyIdx : bodyIdx+endIdx]
		if strings.Contains(bodyFn, `["id"]`) {
			t.Errorf("Omit<BaseEntity, 'id'> should not validate 'id' in body validator:\n%s", bodyFn)
		}
	}
	if !strings.Contains(openAPI, `"additionalProperties"`) {
		t.Errorf("openapi.json missing Record additionalProperties schema")
	}
}


func TestMetaJSDocConstraintsAndExternalProviders(t *testing.T) {
	dir := writeTempProject(t, map[string]string{
		"aether.json": `{"externalProviders": ["Sequelize", "RedisClient"]}`,
		"src/brand.ts": `
export interface CreateBrandInput {
  /** @minLength 2 @maxLength 50 */
  name: string;
  /** @format email */
  contactEmail?: string;
  /** @minimum 1 @integer */
  storeId: number;
  /** @minItems 1 */
  tags: string[];
}

@Service()
export class BrandService {
  constructor(
    private readonly db: Sequelize,
    private readonly redis: RedisClient,
    private readonly logger: AetherLogger,
  ) {}
}

@Controller('/brands')
@Meta({ module: 'brands' })
export class BrandController {
  constructor(private readonly svc: BrandService) {}

  @Post('/')
  @HttpCode(200)
  @Meta({ permissions: ['brands.write'], agentType: 'store-admin' })
  async create(user: CurrentUser<{ id: number }>, body: Body<CreateBrandInput>): Promise<{ ok: boolean }> {
    return { ok: true };
  }
}
`,
	})

	analysis, err := analyzeProject(dir)
	if err != nil {
		t.Fatalf("analyze failed: %v", err)
	}
	appGen, openAPI, _, err := emitApplicationCode(analysis, filepath.Join(dir, "src/generated/app.gen.ts"))
	if err != nil {
		t.Fatalf("emit failed: %v", err)
	}

	for _, must := range []string{
		"providers: { RedisClient: unknown; Sequelize: unknown }",
		`container.register(["Sequelize"], options.providers.Sequelize)`,
		`container.register(["RedisClient"], options.providers.RedisClient)`,
		"new AetherLogger('App')",
		"statusCode: 200,",
		`"agentType":"store-admin"`,
		`"permissions":["brands.write"]`,
		`"module":"brands"`,
		"ctx.executionContext.state.get('user')",
		".trim().length < 2",
		".length > 50",
		"Number.isInteger(",
		"Invalid email address",
		"Must contain at least 1 item(s)",
	} {
		if !strings.Contains(appGen, must) {
			t.Errorf("app.gen.ts missing expected snippet: %q", must)
		}
	}
	for _, mustOpenAPI := range []string{`"minLength": 2`, `"maxLength": 50`, `"format": "email"`, `"minItems": 1`, `"type": "integer"`} {
		if !strings.Contains(openAPI, mustOpenAPI) {
			t.Errorf("openapi.json missing %q", mustOpenAPI)
		}
	}
}

func TestCacheableAndDailyDriverAdapters(t *testing.T) {
	dir := writeTempProject(t, map[string]string{
		"src/catalog.ts": `
@Service()
export class CatalogService {
  constructor(
    private readonly storage: StorageAdapter,
    private readonly jwt: JwtService,
  ) {}

  @Cacheable({ ttlMs: 30_000, key: 'catalog:featured' })
  async getFeatured(storeId: number): Promise<string[]> {
    return ['AJ1'];
  }
}
`,
	})
	analysis, err := analyzeProject(dir)
	if err != nil {
		t.Fatalf("analyze failed: %v", err)
	}
	appGen, _, _, err := emitApplicationCode(analysis, filepath.Join(dir, "src/generated/app.gen.ts"))
	if err != nil {
		t.Fatalf("emit failed: %v", err)
	}
	for _, must := range []string{
		"invokeCacheable(",
		`"key":"catalog:featured"`,
		`"ttlMs":30000`,
		"storage: StorageAdapter;",
		"jwt: JwtService;",
		"cache?: CacheAdapter;",
	} {
		if !strings.Contains(appGen, must) {
			t.Errorf("app.gen.ts missing expected snippet: %q", must)
		}
	}
}
