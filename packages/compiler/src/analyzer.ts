import { relative } from 'node:path';
import {
  ClassDeclaration,
  Decorator,
  Node,
  Project,
  SyntaxKind,
  Type,
  TypeReferenceNode,
} from 'ts-morph';
import { generateTypeArtifacts, type GeneratedTypeArtifacts } from './schema-gen.js';

export type ComponentKind = 'service' | 'repository' | 'controller' | 'native';

export interface AspectMeta {
  kind: 'transactional' | 'rateLimit';
  options?: { max: number; windowMs: number; key?: string };
}

export interface MethodAopMeta {
  methodName: string;
  aspects: AspectMeta[];
}

export type ParamBindingSource = 'body' | 'params' | 'query' | 'headers' | 'request';

export interface RouteParamMeta {
  name: string;
  source: ParamBindingSource;
  typeText: string;
  artifacts?: GeneratedTypeArtifacts;
  /** Property types for Params/Query so strings can be coerced to number/boolean before validation. */
  coercions?: { prop: string; kind: 'number' | 'boolean'; optional: boolean }[];
  openApiParams?: {
    name: string;
    in: 'path' | 'query';
    required: boolean;
    schema: Record<string, unknown>;
  }[];
}

export interface RouteMeta {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  actionName: string;
  params: RouteParamMeta[];
  responseSchema: Record<string, unknown>;
}

export interface ComponentMeta {
  id: string;
  className: string;
  kind: ComponentKind;
  filePath: string;
  relativePath: string;
  provides: string[];
  dependsOn: string[];
  routePrefix?: string;
  routes: RouteMeta[];
  aopMethods: MethodAopMeta[];
  wasmPath?: string;
  nativeMethods?: string[];
}

export interface AnalysisResult {
  projectRoot: string;
  components: ComponentMeta[];
  orderedComponents: ComponentMeta[];
  providerMap: Map<string, ComponentMeta>;
  usesTransactional: boolean;
  usesRateLimit: boolean;
  usesNative: boolean;
  externalTokens: Set<string>;
}

const HTTP_DECORATORS = new Map<string, RouteMeta['method']>([
  ['Get', 'GET'],
  ['Post', 'POST'],
  ['Put', 'PUT'],
  ['Patch', 'PATCH'],
  ['Delete', 'DELETE'],
]);

const EXTERNAL_INFRA_TOKENS = new Set(['TransactionManager', 'SqliteTransactionManager']);

function getDecoratorStringArg(dec: Decorator, index = 0): string | undefined {
  const args = dec.getArguments();
  const arg = args[index];
  if (!arg) return undefined;
  if (Node.isStringLiteral(arg) || Node.isNoSubstitutionTemplateLiteral(arg)) {
    return arg.getLiteralValue();
  }
  return undefined;
}

function getDecoratorObjectProps(dec: Decorator): Record<string, string | number | boolean> {
  const result: Record<string, string | number | boolean> = {};
  const arg = dec.getArguments()[0];
  if (!arg || !Node.isObjectLiteralExpression(arg)) return result;

  for (const prop of arg.getProperties()) {
    if (!Node.isPropertyAssignment(prop)) continue;
    const name = prop.getName().replace(/^['"]|['"]$/g, '');
    const init = prop.getInitializer();
    if (!init) continue;
    if (Node.isStringLiteral(init) || Node.isNoSubstitutionTemplateLiteral(init)) {
      result[name] = init.getLiteralValue();
    } else if (Node.isNumericLiteral(init)) {
      result[name] = Number(init.getLiteralValue());
    } else if (init.getKind() === SyntaxKind.TrueKeyword) {
      result[name] = true;
    } else if (init.getKind() === SyntaxKind.FalseKeyword) {
      result[name] = false;
    }
  }
  return result;
}

function joinPaths(prefix: string, subPath: string): string {
  const a = prefix.replace(/^\/+|\/+$/g, '');
  const b = subPath.replace(/^\/+|\/+$/g, '');
  const joined = [a, b].filter(Boolean).join('/');
  return '/' + joined;
}

function extractCoercionsAndOpenApiParams(
  type: Type,
  location: 'path' | 'query',
): {
  coercions: { prop: string; kind: 'number' | 'boolean'; optional: boolean }[];
  openApiParams: {
    name: string;
    in: 'path' | 'query';
    required: boolean;
    schema: Record<string, unknown>;
  }[];
} {
  const coercions: { prop: string; kind: 'number' | 'boolean'; optional: boolean }[] = [];
  const openApiParams: {
    name: string;
    in: 'path' | 'query';
    required: boolean;
    schema: Record<string, unknown>;
  }[] = [];

  for (const prop of type.getProperties()) {
    const propName = prop.getName();
    if (propName.startsWith('__')) continue;

    const decl = prop.getValueDeclaration() ?? prop.getDeclarations()[0];
    const rawType = decl ? prop.getTypeAtLocation(decl) : prop.getDeclaredType();
    const isOpt =
      prop.isOptional() ||
      (rawType.isUnion() && rawType.getUnionTypes().some((u) => u.isUndefined()));
    const nonUndef = rawType.isUnion()
      ? rawType.getUnionTypes().filter((u) => !u.isUndefined())
      : [rawType];
    const effective = nonUndef.length === 1 ? nonUndef[0]! : rawType;

    if (effective.isNumber()) {
      coercions.push({ prop: propName, kind: 'number', optional: isOpt });
      openApiParams.push({
        name: propName,
        in: location,
        required: location === 'path' ? true : !isOpt,
        schema: { type: 'number' },
      });
    } else if (effective.isBoolean()) {
      coercions.push({ prop: propName, kind: 'boolean', optional: isOpt });
      openApiParams.push({
        name: propName,
        in: location,
        required: location === 'path' ? true : !isOpt,
        schema: { type: 'boolean' },
      });
    } else {
      openApiParams.push({
        name: propName,
        in: location,
        required: location === 'path' ? true : !isOpt,
        schema: { type: 'string' },
      });
    }
  }

  return { coercions, openApiParams };
}

function unwrapPromiseType(t: Type): Type {
  if (t.getSymbol()?.getName() === 'Promise') {
    const args = t.getTypeArguments();
    if (args[0]) return args[0];
  }
  return t;
}

function analyzeClass(cls: ClassDeclaration, projectRoot: string): ComponentMeta | undefined {
  const className = cls.getName();
  if (!className) return undefined;

  const serviceDec = cls.getDecorator('Service');
  const repoDec = cls.getDecorator('Repository');
  const controllerDec = cls.getDecorator('Controller');
  const nativeDec = cls.getDecorator('NativeService');

  let kind: ComponentKind | undefined;
  let routePrefix: string | undefined;
  let explicitToken: string | undefined;
  let wasmPath: string | undefined;

  if (controllerDec) {
    kind = 'controller';
    routePrefix = getDecoratorStringArg(controllerDec, 0) ?? '';
  } else if (repoDec) {
    kind = 'repository';
    const opts = getDecoratorObjectProps(repoDec);
    if (typeof opts.token === 'string') explicitToken = opts.token;
  } else if (serviceDec) {
    kind = 'service';
    const opts = getDecoratorObjectProps(serviceDec);
    if (typeof opts.token === 'string') explicitToken = opts.token;
  } else if (nativeDec) {
    kind = 'native';
    const opts = getDecoratorObjectProps(nativeDec);
    if (typeof opts.wasm === 'string') {
      wasmPath = opts.wasm;
    } else {
      throw new Error(
        `[SpireJS Compiler Error] @NativeService on ${className} requires { wasm: "<path>" }.`,
      );
    }
  }

  if (!kind) return undefined;

  const filePath = cls.getSourceFile().getFilePath();
  const relativePath = relative(projectRoot, filePath);

  // Collect all provided DI tokens: class name + explicit token + every implemented interface!
  const provides = new Set<string>([className]);
  if (explicitToken) provides.add(explicitToken);

  for (const impl of cls.getImplements()) {
    const expr = impl.getExpression();
    const ifaceName = expr.getText().trim();
    if (ifaceName) {
      provides.add(ifaceName);
    }
  }

  // Extract constructor dependencies by TypeScript type name (zero reflect-metadata!)
  const dependsOn: string[] = [];
  if (kind !== 'native') {
    const ctor = cls.getConstructors()[0];
    if (ctor) {
      for (const param of ctor.getParameters()) {
        const typeNode = param.getTypeNode();
        let tokenName: string | undefined;
        if (typeNode && Node.isTypeReference(typeNode)) {
          tokenName = typeNode.getTypeName().getText().trim();
        } else {
          tokenName = param.getType().getSymbol()?.getName();
        }
        if (!tokenName) {
          throw new Error(
            `[SpireJS Compiler Error] Constructor parameter "${param.getName()}" of ${className} (${relativePath}) must have an explicit type annotation.`,
          );
        }
        dependsOn.push(tokenName);
      }
    }
  }

  // Extract AOP method decorators (@Transactional, @RateLimit)
  const aopMethods: MethodAopMeta[] = [];
  const routes: RouteMeta[] = [];

  for (const method of cls.getMethods()) {
    const methodName = method.getName();
    const aspects: AspectMeta[] = [];

    if (method.getDecorator('Transactional')) {
      aspects.push({ kind: 'transactional' });
    }

    const rateLimitDec = method.getDecorator('RateLimit');
    if (rateLimitDec) {
      const opts = getDecoratorObjectProps(rateLimitDec);
      const max = typeof opts.max === 'number' ? opts.max : 60;
      const windowMs = typeof opts.windowMs === 'number' ? opts.windowMs : 60_000;
      const key = typeof opts.key === 'string' ? opts.key : `${className}.${methodName}`;
      aspects.push({ kind: 'rateLimit', options: { max, windowMs, key } });
    }

    if (aspects.length > 0) {
      aopMethods.push({ methodName, aspects });
    }

    // Extract HTTP route decorators if controller
    if (kind === 'controller') {
      for (const dec of method.getDecorators()) {
        const httpMethod = HTTP_DECORATORS.get(dec.getName());
        if (!httpMethod) continue;

        const subPath = getDecoratorStringArg(dec, 0) ?? '';
        const fullPath = joinPaths(routePrefix ?? '', subPath);
        const routeParams: RouteParamMeta[] = [];

        for (const param of method.getParameters()) {
          const pName = param.getName();
          const typeNode = param.getTypeNode();

          if (typeNode && Node.isTypeReference(typeNode)) {
            const ref = typeNode as TypeReferenceNode;
            const wrapperName = ref.getTypeName().getText().trim();
            const typeArg = ref.getTypeArguments()[0];

            if (wrapperName === 'Body' && typeArg) {
              const innerType = typeArg.getType();
              const artifacts = generateTypeArtifacts(innerType, 'rawBody', `''`);
              routeParams.push({
                name: pName,
                source: 'body',
                typeText: typeArg.getText(),
                artifacts,
              });
              continue;
            }

            if (wrapperName === 'Params' && typeArg) {
              const innerType = typeArg.getType();
              const { coercions, openApiParams } = extractCoercionsAndOpenApiParams(
                innerType,
                'path',
              );
              const artifacts = generateTypeArtifacts(innerType, 'coercedParams', `''`);
              routeParams.push({
                name: pName,
                source: 'params',
                typeText: typeArg.getText(),
                artifacts,
                coercions,
                openApiParams,
              });
              continue;
            }

            if (wrapperName === 'Query' && typeArg) {
              const innerType = typeArg.getType();
              const { coercions, openApiParams } = extractCoercionsAndOpenApiParams(
                innerType,
                'query',
              );
              const artifacts = generateTypeArtifacts(innerType, 'coercedQuery', `''`);
              routeParams.push({
                name: pName,
                source: 'query',
                typeText: typeArg.getText(),
                artifacts,
                coercions,
                openApiParams,
              });
              continue;
            }

            if (wrapperName === 'Headers' && typeArg) {
              routeParams.push({
                name: pName,
                source: 'headers',
                typeText: typeArg.getText(),
              });
              continue;
            }

            if (wrapperName === 'Request') {
              routeParams.push({
                name: pName,
                source: 'request',
                typeText: 'Request',
              });
              continue;
            }
          }

          throw new Error(
            `[SpireJS Compiler Error] Route parameter "${pName}" in ${className}.${methodName} (${relativePath}) must use Body<T>, Params<T>, Query<T>, Headers<T>, or Request.`,
          );
        }

        const returnType = unwrapPromiseType(method.getReturnType());
        const responseSchema = generateTypeArtifacts(returnType, 'res', `''`).openApiSchema;

        routes.push({
          method: httpMethod,
          path: fullPath,
          actionName: methodName,
          params: routeParams,
          responseSchema,
        });
      }
    }
  }

  return {
    id: className,
    className,
    kind,
    filePath,
    relativePath,
    provides: Array.from(provides),
    dependsOn,
    routePrefix,
    routes,
    aopMethods,
    wasmPath,
    nativeMethods: kind === 'native' ? cls.getMethods().map((m) => m.getName()) : undefined,
  };
}

export function analyzeProject(tsConfigFilePath: string, projectRoot: string): AnalysisResult {
  const project = new Project({ tsConfigFilePath });
  const components: ComponentMeta[] = [];

  for (const sf of project.getSourceFiles()) {
    const path = sf.getFilePath();
    if (path.includes('/generated/') || path.endsWith('.gen.ts') || path.includes('/node_modules/')) {
      continue;
    }
    for (const cls of sf.getClasses()) {
      const meta = analyzeClass(cls, projectRoot);
      if (meta) components.push(meta);
    }
  }

  // Build token -> provider map and check duplicates
  const providerMap = new Map<string, ComponentMeta>();
  for (const comp of components) {
    for (const token of comp.provides) {
      const existing = providerMap.get(token);
      if (existing && existing.id !== comp.id) {
        throw new Error(
          `[SpireJS Compiler Error] Ambiguous DI provider for token "${token}": both ${existing.className} (${existing.relativePath}) and ${comp.className} (${comp.relativePath}) provide it.`,
        );
      }
      providerMap.set(token, comp);
    }
  }

  // Validate dependencies & compute topological sort (DFS with cycle detection)
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const orderedComponents: ComponentMeta[] = [];
  const externalTokens = new Set<string>();

  function visit(comp: ComponentMeta, stack: string[]): void {
    if (visited.has(comp.id)) return;
    if (visiting.has(comp.id)) {
      const cycleStart = stack.indexOf(comp.id);
      const cycle = [...stack.slice(cycleStart), comp.id].join(' -> ');
      throw new Error(`[SpireJS Compiler Error] Circular dependency detected: ${cycle}`);
    }

    visiting.add(comp.id);
    for (const depToken of comp.dependsOn) {
      const depComp = providerMap.get(depToken);
      if (!depComp) {
        if (EXTERNAL_INFRA_TOKENS.has(depToken)) {
          externalTokens.add(depToken);
          continue;
        }
        throw new Error(
          `[SpireJS Compiler Error] Unresolved dependency "${depToken}" required by ${comp.className} (${comp.relativePath}). Did you forget @Service(), @Repository(), or @NativeService()?`,
        );
      }
      visit(depComp, [...stack, comp.id]);
    }
    visiting.delete(comp.id);
    visited.add(comp.id);
    orderedComponents.push(comp);
  }

  for (const comp of components) {
    visit(comp, []);
  }

  const usesTransactional = components.some((c) =>
    c.aopMethods.some((m) => m.aspects.some((a) => a.kind === 'transactional')),
  );
  const usesRateLimit = components.some((c) =>
    c.aopMethods.some((m) => m.aspects.some((a) => a.kind === 'rateLimit')),
  );
  const usesNative = components.some((c) => c.kind === 'native');

  if (usesTransactional) {
    externalTokens.add('TransactionManager');
  }

  return {
    projectRoot,
    components,
    orderedComponents,
    providerMap,
    usesTransactional,
    usesRateLimit,
    usesNative,
    externalTokens,
  };
}
