import { Type, Symbol as MorphSymbol } from 'ts-morph';

export interface GeneratedTypeArtifacts {
  /** Generated TypeScript statements validating `val` at `pathExpr` and pushing issues to `issues`. */
  validatorStatements: string;
  /** OpenAPI 3.1 JSON Schema representation. */
  openApiSchema: Record<string, unknown>;
}

function isUndefinedType(t: Type): boolean {
  return t.isUndefined() || t.getText() === 'undefined';
}

function stripUndefinedFromUnion(t: Type): { inner: Type; optional: boolean } {
  if (!t.isUnion()) {
    return { inner: t, optional: isUndefinedType(t) };
  }
  const members = t.getUnionTypes();
  const nonUndefined = members.filter((m) => !isUndefinedType(m));
  const optional = nonUndefined.length < members.length;
  if (nonUndefined.length === 1) {
    return { inner: nonUndefined[0]!, optional };
  }
  return { inner: t, optional };
}

function isPlainObjectType(t: Type): boolean {
  if (
    t.isString() ||
    t.isNumber() ||
    t.isBoolean() ||
    t.isNull() ||
    t.isUndefined() ||
    t.isLiteral() ||
    t.isArray() ||
    t.isTuple() ||
    t.isUnion()
  ) {
    return false;
  }
  const text = t.getText();
  if (text === 'Date' || text === 'Request' || text === 'Response' || text === 'unknown' || text === 'any') {
    return false;
  }
  return t.isObject() && t.getProperties().length > 0;
}

/**
 * Generates zero-dependency inline runtime validation code AND an OpenAPI 3.1 schema
 * directly from a real TypeScript TypeChecker Type.
 */
export function generateTypeArtifacts(
  type: Type,
  valExpr: string,
  pathExpr: string,
  depth = 0,
): GeneratedTypeArtifacts {
  if (depth > 8) {
    return { validatorStatements: '', openApiSchema: { type: 'object' } };
  }

  const { inner, optional } = stripUndefinedFromUnion(type);

  // String literal
  if (inner.isStringLiteral()) {
    const lit = JSON.stringify(inner.getLiteralValue());
    return {
      validatorStatements: `if (${valExpr} !== ${lit}) { issues.push({ path: ${pathExpr}, message: 'Expected literal ' + ${JSON.stringify(lit)} }); }`,
      openApiSchema: { type: 'string', enum: [inner.getLiteralValue()] },
    };
  }

  // Number literal
  if (inner.isNumberLiteral()) {
    const lit = inner.getLiteralValue();
    return {
      validatorStatements: `if (${valExpr} !== ${lit}) { issues.push({ path: ${pathExpr}, message: 'Expected literal ${lit}' }); }`,
      openApiSchema: { type: 'number', enum: [lit] },
    };
  }

  // Boolean literal
  if (inner.isBooleanLiteral()) {
    const lit = inner.getText() === 'true';
    return {
      validatorStatements: `if (${valExpr} !== ${lit}) { issues.push({ path: ${pathExpr}, message: 'Expected literal ${lit}' }); }`,
      openApiSchema: { type: 'boolean', enum: [lit] },
    };
  }

  // Primitives
  if (inner.isString()) {
    return {
      validatorStatements: `if (typeof ${valExpr} !== 'string') { issues.push({ path: ${pathExpr}, message: 'Expected string' }); }`,
      openApiSchema: { type: 'string' },
    };
  }

  if (inner.isNumber()) {
    return {
      validatorStatements: `if (typeof ${valExpr} !== 'number' || Number.isNaN(${valExpr})) { issues.push({ path: ${pathExpr}, message: 'Expected number' }); }`,
      openApiSchema: { type: 'number' },
    };
  }

  if (inner.isBoolean()) {
    return {
      validatorStatements: `if (typeof ${valExpr} !== 'boolean') { issues.push({ path: ${pathExpr}, message: 'Expected boolean' }); }`,
      openApiSchema: { type: 'boolean' },
    };
  }

  // Union of literals (e.g. 'USD' | 'EUR' | 'GBP')
  if (inner.isUnion()) {
    const members = inner.getUnionTypes().filter((m) => !isUndefinedType(m));
    const allStringLiterals = members.length > 0 && members.every((m) => m.isStringLiteral());
    if (allStringLiterals) {
      const allowed = members.map((m) => m.getLiteralValue());
      const allowedJson = JSON.stringify(allowed);
      return {
        validatorStatements: `if (!${allowedJson}.includes(${valExpr} as string)) { issues.push({ path: ${pathExpr}, message: 'Expected one of: ${allowed.join(', ')}' }); }`,
        openApiSchema: { type: 'string', enum: allowed },
      };
    }
    const allNumberLiterals = members.length > 0 && members.every((m) => m.isNumberLiteral());
    if (allNumberLiterals) {
      const allowed = members.map((m) => m.getLiteralValue());
      const allowedJson = JSON.stringify(allowed);
      return {
        validatorStatements: `if (!${allowedJson}.includes(${valExpr} as number)) { issues.push({ path: ${pathExpr}, message: 'Expected one of: ${allowed.join(', ')}' }); }`,
        openApiSchema: { type: 'number', enum: allowed },
      };
    }

    // Fallback union schema
    const subSchemas = members.map(
      (m) => generateTypeArtifacts(m, valExpr, pathExpr, depth + 1).openApiSchema,
    );
    return {
      validatorStatements: optional
        ? `if (${valExpr} !== undefined && ${valExpr} === null) { issues.push({ path: ${pathExpr}, message: 'Unexpected null value' }); }`
        : '',
      openApiSchema: { oneOf: subSchemas },
    };
  }

  // Arrays
  if (inner.isArray()) {
    const elemType = inner.getArrayElementTypeOrThrow();
    const idxVar = `i_${depth}`;
    const itemVar = `item_${depth}`;
    const sub = generateTypeArtifacts(
      elemType,
      itemVar,
      `${pathExpr} + '[' + ${idxVar} + ']'`,
      depth + 1,
    );
    const stmt = [
      `if (!Array.isArray(${valExpr})) {`,
      `  issues.push({ path: ${pathExpr}, message: 'Expected array' });`,
      `} else {`,
      `  for (let ${idxVar} = 0; ${idxVar} < (${valExpr} as unknown[]).length; ${idxVar}++) {`,
      `    const ${itemVar} = (${valExpr} as unknown[])[${idxVar}];`,
      indent(sub.validatorStatements, 4),
      `  }`,
      `}`,
    ].join('\n');

    return {
      validatorStatements: stmt,
      openApiSchema: { type: 'array', items: sub.openApiSchema },
    };
  }

  // Object / Interface
  if (isPlainObjectType(inner)) {
    const props = inner.getProperties();
    const objVar = `obj_${depth}`;
    const checks: string[] = [];
    const schemaProps: Record<string, unknown> = {};
    const requiredProps: string[] = [];

    for (const prop of props) {
      const propName = prop.getName();
      if (propName.startsWith('__')) continue;

      const propType = getPropertyType(prop);
      const isOptionalProp = prop.isOptional() || stripUndefinedFromUnion(propType).optional;
      const propValExpr = `${objVar}[${JSON.stringify(propName)}]`;
      const propPathExpr =
        pathExpr === `''`
          ? JSON.stringify(propName)
          : `${pathExpr} ? ${pathExpr} + '.' + ${JSON.stringify(propName)} : ${JSON.stringify(propName)}`;

      const sub = generateTypeArtifacts(propType, propValExpr, propPathExpr, depth + 1);
      schemaProps[propName] = sub.openApiSchema;

      if (isOptionalProp) {
        checks.push(
          `if (${propValExpr} !== undefined) {\n${indent(sub.validatorStatements, 2)}\n}`,
        );
      } else {
        requiredProps.push(propName);
        checks.push(
          `if (${propValExpr} === undefined || ${propValExpr} === null) {\n` +
            `  issues.push({ path: ${propPathExpr}, message: 'Required field is missing' });\n` +
            `} else {\n${indent(sub.validatorStatements, 2)}\n}`,
        );
      }
    }

    const objPathExpr = pathExpr === `''` ? `'$body'` : pathExpr;
    const stmt = [
      `if (typeof ${valExpr} !== 'object' || ${valExpr} === null || Array.isArray(${valExpr})) {`,
      `  issues.push({ path: ${objPathExpr}, message: 'Expected JSON object' });`,
      `} else {`,
      `  const ${objVar} = ${valExpr} as Record<string, unknown>;`,
      indent(checks.join('\n'), 2),
      `}`,
    ].join('\n');

    return {
      validatorStatements: stmt,
      openApiSchema: {
        type: 'object',
        properties: schemaProps,
        ...(requiredProps.length > 0 ? { required: requiredProps } : {}),
      },
    };
  }

  // Fallback
  return {
    validatorStatements: '',
    openApiSchema: {},
  };
}

function getPropertyType(prop: MorphSymbol): Type {
  const decl = prop.getValueDeclaration() ?? prop.getDeclarations()[0];
  if (decl) {
    return prop.getTypeAtLocation(decl);
  }
  return prop.getDeclaredType();
}

function indent(code: string, spaces: number): string {
  if (!code) return '';
  const pad = ' '.repeat(spaces);
  return code
    .split('\n')
    .map((line) => (line ? pad + line : line))
    .join('\n');
}
