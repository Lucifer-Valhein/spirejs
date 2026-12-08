package main

import (
	"encoding/json"
	"fmt"
	"strings"
)

type GeneratedTypeArtifacts struct {
	ValidatorStatements string
	OpenAPISchema       map[string]any
}

type TypeRegistry struct {
	Types map[string]*TypeExpr
}

func extractLiteralKeys(r *TypeRegistry, t *TypeExpr) map[string]bool {
	keys := make(map[string]bool)
	resolved := r.resolve(t, 0)
	if resolved == nil {
		return keys
	}
	if resolved.Kind == TypeStringLit {
		keys[resolved.StrVal] = true
	} else if resolved.Kind == TypeUnion {
		for _, m := range resolved.Members {
			for k := range extractLiteralKeys(r, m) {
				keys[k] = true
			}
		}
	}
	return keys
}

func (r *TypeRegistry) resolve(t *TypeExpr, depth int) *TypeExpr {
	if t == nil || depth > 16 {
		return t
	}
	if t.Kind == TypeIntersection {
		merged := &TypeExpr{Kind: TypeObject}
		seen := make(map[string]int)
		for _, m := range t.Members {
			rm := r.resolve(m, depth+1)
			if rm != nil && rm.Kind == TypeObject {
				for _, prop := range rm.Props {
					if idx, ok := seen[prop.Name]; ok {
						merged.Props[idx] = prop
					} else {
						seen[prop.Name] = len(merged.Props)
						merged.Props = append(merged.Props, prop)
					}
				}
			}
		}
		return merged
	}
	if t.Kind == TypeNamed {
		// Built-in TypeScript utility types!
		switch t.Name {
		case "Partial":
			if len(t.Args) == 1 {
				inner := r.resolve(t.Args[0], depth+1)
				if inner != nil && inner.Kind == TypeObject {
					out := &TypeExpr{Kind: TypeObject}
					for _, p := range inner.Props {
						out.Props = append(out.Props, TypeProp{Name: p.Name, Optional: true, Type: p.Type, Constraints: p.Constraints})
					}
					return out
				}
			}
		case "Required":
			if len(t.Args) == 1 {
				inner := r.resolve(t.Args[0], depth+1)
				if inner != nil && inner.Kind == TypeObject {
					out := &TypeExpr{Kind: TypeObject}
					for _, p := range inner.Props {
						out.Props = append(out.Props, TypeProp{Name: p.Name, Optional: false, Type: p.Type, Constraints: p.Constraints})
					}
					return out
				}
			}
		case "Pick":
			if len(t.Args) == 2 {
				inner := r.resolve(t.Args[0], depth+1)
				keys := extractLiteralKeys(r, t.Args[1])
				if inner != nil && inner.Kind == TypeObject {
					out := &TypeExpr{Kind: TypeObject}
					for _, p := range inner.Props {
						if keys[p.Name] {
							out.Props = append(out.Props, p)
						}
					}
					return out
				}
			}
		case "Omit":
			if len(t.Args) == 2 {
				inner := r.resolve(t.Args[0], depth+1)
				keys := extractLiteralKeys(r, t.Args[1])
				if inner != nil && inner.Kind == TypeObject {
					out := &TypeExpr{Kind: TypeObject}
					for _, p := range inner.Props {
						if !keys[p.Name] {
							out.Props = append(out.Props, p)
						}
					}
					return out
				}
			}
		}
		if target, ok := r.Types[t.Name]; ok {
			return r.resolve(target, depth+1)
		}
	}
	return t
}

func isUndefinedType(t *TypeExpr) bool {
	return t != nil && t.Kind == TypeNamed && t.Name == "undefined"
}

func stripUndefined(r *TypeRegistry, t *TypeExpr) (*TypeExpr, bool) {
	resolved := r.resolve(t, 0)
	if resolved == nil || resolved.Kind != TypeUnion {
		return resolved, isUndefinedType(resolved)
	}
	var nonUndef []*TypeExpr
	for _, m := range resolved.Members {
		rm := r.resolve(m, 0)
		if !isUndefinedType(rm) {
			nonUndef = append(nonUndef, rm)
		}
	}
	opt := len(nonUndef) < len(resolved.Members)
	if len(nonUndef) == 1 {
		return nonUndef[0], opt
	}
	return &TypeExpr{Kind: TypeUnion, Members: nonUndef}, opt
}

func mustJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

func indentLines(code string, spaces int) string {
	if code == "" {
		return ""
	}
	pad := strings.Repeat(" ", spaces)
	lines := strings.Split(code, "\n")
	for i, l := range lines {
		if l != "" {
			lines[i] = pad + l
		}
	}
	return strings.Join(lines, "\n")
}

func (r *TypeRegistry) generateTypeArtifacts(
	t *TypeExpr,
	valExpr string,
	pathExpr string,
	depth int,
) GeneratedTypeArtifacts {
	if t == nil || depth > 8 {
		return GeneratedTypeArtifacts{OpenAPISchema: map[string]any{}}
	}

	inner, opt := stripUndefined(r, t)
	if inner == nil {
		return GeneratedTypeArtifacts{OpenAPISchema: map[string]any{}}
	}

	switch inner.Kind {
	case TypeStringLit:
		lit := mustJSON(inner.StrVal)
		return GeneratedTypeArtifacts{
			ValidatorStatements: fmt.Sprintf(
				`if (%s !== %s) { issues.push({ path: %s, message: 'Expected literal ' + %s }); }`,
				valExpr, lit, pathExpr, mustJSON(lit),
			),
			OpenAPISchema: map[string]any{"type": "string", "enum": []string{inner.StrVal}},
		}

	case TypeNumberLit:
		return GeneratedTypeArtifacts{
			ValidatorStatements: fmt.Sprintf(
				`if (%s !== %v) { issues.push({ path: %s, message: 'Expected literal %v' }); }`,
				valExpr, inner.NumVal, pathExpr, inner.NumVal,
			),
			OpenAPISchema: map[string]any{"type": "number", "enum": []float64{inner.NumVal}},
		}

	case TypeBoolLit:
		return GeneratedTypeArtifacts{
			ValidatorStatements: fmt.Sprintf(
				`if (%s !== %v) { issues.push({ path: %s, message: 'Expected literal %v' }); }`,
				valExpr, inner.BoolVal, pathExpr, inner.BoolVal,
			),
			OpenAPISchema: map[string]any{"type": "boolean", "enum": []bool{inner.BoolVal}},
		}

	case TypeNamed:
		switch inner.Name {
		case "string":
			return GeneratedTypeArtifacts{
				ValidatorStatements: fmt.Sprintf(
					`if (typeof %s !== 'string') { issues.push({ path: %s, message: 'Expected string' }); }`,
					valExpr, pathExpr,
				),
				OpenAPISchema: map[string]any{"type": "string"},
			}
		case "number":
			return GeneratedTypeArtifacts{
				ValidatorStatements: fmt.Sprintf(
					`if (typeof %s !== 'number' || Number.isNaN(%s)) { issues.push({ path: %s, message: 'Expected number' }); }`,
					valExpr, valExpr, pathExpr,
				),
				OpenAPISchema: map[string]any{"type": "number"},
			}
		case "boolean":
			return GeneratedTypeArtifacts{
				ValidatorStatements: fmt.Sprintf(
					`if (typeof %s !== 'boolean') { issues.push({ path: %s, message: 'Expected boolean' }); }`,
					valExpr, pathExpr,
				),
				OpenAPISchema: map[string]any{"type": "boolean"},
			}
		case "null":
			return GeneratedTypeArtifacts{
				ValidatorStatements: fmt.Sprintf(
					`if (%s !== null) { issues.push({ path: %s, message: 'Expected null' }); }`,
					valExpr, pathExpr,
				),
				OpenAPISchema: map[string]any{"type": "null"},
			}
		case "Record":
			if len(inner.Args) == 2 {
				kVar := fmt.Sprintf("rk_%d", depth)
				vVar := fmt.Sprintf("rv_%d", depth)
				recPath := fmt.Sprintf(`%s ? %s + '.' + %s : %s`, pathExpr, pathExpr, kVar, kVar)
				if pathExpr == `''` {
					recPath = kVar
				}
				sub := r.generateTypeArtifacts(inner.Args[1], vVar, recPath, depth+1)
				objPathExpr := pathExpr
				if objPathExpr == `''` {
					objPathExpr = `'$body'`
				}
				stmt := strings.Join([]string{
					fmt.Sprintf(`if (typeof %s !== 'object' || %s === null || Array.isArray(%s)) {`, valExpr, valExpr, valExpr),
					fmt.Sprintf(`  issues.push({ path: %s, message: 'Expected JSON object' });`, objPathExpr),
					`} else {`,
					fmt.Sprintf(`  for (const [%s, %s] of Object.entries(%s as Record<string, unknown>)) {`, kVar, vVar, valExpr),
					indentLines(sub.ValidatorStatements, 4),
					`  }`,
					`}`,
				}, "\n")
				return GeneratedTypeArtifacts{
					ValidatorStatements: stmt,
					OpenAPISchema: map[string]any{
						"type":                 "object",
						"additionalProperties": sub.OpenAPISchema,
					},
				}
			}
			return GeneratedTypeArtifacts{OpenAPISchema: map[string]any{"type": "object"}}
		default:
			return GeneratedTypeArtifacts{OpenAPISchema: map[string]any{"type": "object"}}
		}

	case TypeUnion:
		allStr := len(inner.Members) > 0
		allNum := len(inner.Members) > 0
		var strVals []string
		var numVals []float64
		for _, m := range inner.Members {
			rm := r.resolve(m, 0)
			if rm == nil || rm.Kind != TypeStringLit {
				allStr = false
			} else {
				strVals = append(strVals, rm.StrVal)
			}
			if rm == nil || rm.Kind != TypeNumberLit {
				allNum = false
			} else {
				numVals = append(numVals, rm.NumVal)
			}
		}
		if allStr {
			allowedJSON := mustJSON(strVals)
			return GeneratedTypeArtifacts{
				ValidatorStatements: fmt.Sprintf(
					`if (!%s.includes(%s as string)) { issues.push({ path: %s, message: 'Expected one of: %s' }); }`,
					allowedJSON, valExpr, pathExpr, strings.Join(strVals, ", "),
				),
				OpenAPISchema: map[string]any{"type": "string", "enum": strVals},
			}
		}
		if allNum {
			allowedJSON := mustJSON(numVals)
			return GeneratedTypeArtifacts{
				ValidatorStatements: fmt.Sprintf(
					`if (!%s.includes(%s as number)) { issues.push({ path: %s, message: 'Expected one of: %v' }); }`,
					allowedJSON, valExpr, pathExpr, numVals,
				),
				OpenAPISchema: map[string]any{"type": "number", "enum": numVals},
			}
		}
		var subSchemas []map[string]any
		for _, m := range inner.Members {
			sub := r.generateTypeArtifacts(m, valExpr, pathExpr, depth+1)
			subSchemas = append(subSchemas, sub.OpenAPISchema)
		}
		stmt := ""
		if opt {
			stmt = fmt.Sprintf(
				`if (%s !== undefined && %s === null) { issues.push({ path: %s, message: 'Unexpected null value' }); }`,
				valExpr, valExpr, pathExpr,
			)
		}
		return GeneratedTypeArtifacts{
			ValidatorStatements: stmt,
			OpenAPISchema:       map[string]any{"oneOf": subSchemas},
		}

	case TypeArray:
		idxVar := fmt.Sprintf("i_%d", depth)
		itemVar := fmt.Sprintf("item_%d", depth)
		sub := r.generateTypeArtifacts(
			inner.Elem,
			itemVar,
			fmt.Sprintf(`%s + '[' + %s + ']'`, pathExpr, idxVar),
			depth+1,
		)
		stmt := strings.Join([]string{
			fmt.Sprintf(`if (!Array.isArray(%s)) {`, valExpr),
			fmt.Sprintf(`  issues.push({ path: %s, message: 'Expected array' });`, pathExpr),
			`} else {`,
			fmt.Sprintf(`  for (let %s = 0; %s < (%s as unknown[]).length; %s++) {`, idxVar, idxVar, valExpr, idxVar),
			fmt.Sprintf(`    const %s = (%s as unknown[])[%s];`, itemVar, valExpr, idxVar),
			indentLines(sub.ValidatorStatements, 4),
			`  }`,
			`}`,
		}, "\n")
		return GeneratedTypeArtifacts{
			ValidatorStatements: stmt,
			OpenAPISchema:       map[string]any{"type": "array", "items": sub.OpenAPISchema},
		}

	case TypeObject:
		objVar := fmt.Sprintf("obj_%d", depth)
		var checks []string
		schemaProps := make(map[string]any)
		var requiredProps []string

		for _, prop := range inner.Props {
			if strings.HasPrefix(prop.Name, "__") {
				continue
			}
			_, unionOpt := stripUndefined(r, prop.Type)
			isOpt := prop.Optional || unionOpt

			propValExpr := fmt.Sprintf(`%s[%s]`, objVar, mustJSON(prop.Name))
			var propPathExpr string
			if pathExpr == `''` {
				propPathExpr = mustJSON(prop.Name)
			} else {
				propPathExpr = fmt.Sprintf(`%s + '.' + %s`, pathExpr, mustJSON(prop.Name))
			}

			sub := r.generateTypeArtifacts(prop.Type, propValExpr, propPathExpr, depth+1)
			extraChecks := emitConstraintChecks(prop.Constraints, propValExpr, propPathExpr, sub.OpenAPISchema)
			combinedStmt := sub.ValidatorStatements
			if extraChecks != "" {
				if combinedStmt != "" {
					combinedStmt += "\n" + extraChecks
				} else {
					combinedStmt = extraChecks
				}
			}
			schemaProps[prop.Name] = sub.OpenAPISchema

			if isOpt {
				checks = append(checks, fmt.Sprintf(
					"if (%s !== undefined) {\n%s\n}",
					propValExpr, indentLines(combinedStmt, 2),
				))
			} else {
				requiredProps = append(requiredProps, prop.Name)
				checks = append(checks, fmt.Sprintf(
					"if (%s === undefined || %s === null) {\n  issues.push({ path: %s, message: 'Required field is missing' });\n} else {\n%s\n}",
					propValExpr, propValExpr, propPathExpr, indentLines(combinedStmt, 2),
				))
			}
		}

		objPathExpr := pathExpr
		if objPathExpr == `''` {
			objPathExpr = `'$body'`
		}

		stmt := strings.Join([]string{
			fmt.Sprintf(`if (typeof %s !== 'object' || %s === null || Array.isArray(%s)) {`, valExpr, valExpr, valExpr),
			fmt.Sprintf(`  issues.push({ path: %s, message: 'Expected JSON object' });`, objPathExpr),
			`} else {`,
			fmt.Sprintf(`  const %s = %s as Record<string, unknown>;`, objVar, valExpr),
			indentLines(strings.Join(checks, "\n"), 2),
			`}`,
		}, "\n")

		schema := map[string]any{
			"type":       "object",
			"properties": schemaProps,
		}
		if len(requiredProps) > 0 {
			schema["required"] = requiredProps
		}
		return GeneratedTypeArtifacts{ValidatorStatements: stmt, OpenAPISchema: schema}
	}

	return GeneratedTypeArtifacts{OpenAPISchema: map[string]any{}}
}

func emitConstraintChecks(c *PropConstraints, valExpr, pathExpr string, schema map[string]any) string {
	if c == nil {
		return ""
	}
	var lines []string
	if c.MinLength != nil {
		schema["minLength"] = *c.MinLength
		lines = append(lines, fmt.Sprintf(
			`if (typeof %s === 'string' && %s.trim().length < %d) { issues.push({ path: %s, message: 'Must be at least %d character(s)' }); }`,
			valExpr, valExpr, *c.MinLength, pathExpr, *c.MinLength,
		))
	}
	if c.MaxLength != nil {
		schema["maxLength"] = *c.MaxLength
		lines = append(lines, fmt.Sprintf(
			`if (typeof %s === 'string' && %s.length > %d) { issues.push({ path: %s, message: 'Must be at most %d character(s)' }); }`,
			valExpr, valExpr, *c.MaxLength, pathExpr, *c.MaxLength,
		))
	}
	if c.Integer {
		schema["type"] = "integer"
		lines = append(lines, fmt.Sprintf(
			`if (typeof %s === 'number' && !Number.isInteger(%s)) { issues.push({ path: %s, message: 'Expected integer' }); }`,
			valExpr, valExpr, pathExpr,
		))
	}
	if c.Minimum != nil {
		schema["minimum"] = *c.Minimum
		lines = append(lines, fmt.Sprintf(
			`if (typeof %s === 'number' && %s < %v) { issues.push({ path: %s, message: 'Must be >= %v' }); }`,
			valExpr, valExpr, *c.Minimum, pathExpr, *c.Minimum,
		))
	}
	if c.Maximum != nil {
		schema["maximum"] = *c.Maximum
		lines = append(lines, fmt.Sprintf(
			`if (typeof %s === 'number' && %s > %v) { issues.push({ path: %s, message: 'Must be <= %v' }); }`,
			valExpr, valExpr, *c.Maximum, pathExpr, *c.Maximum,
		))
	}
	if c.MinItems != nil {
		schema["minItems"] = *c.MinItems
		lines = append(lines, fmt.Sprintf(
			`if (Array.isArray(%s) && %s.length < %d) { issues.push({ path: %s, message: 'Must contain at least %d item(s)' }); }`,
			valExpr, valExpr, *c.MinItems, pathExpr, *c.MinItems,
		))
	}
	if c.Format == "email" {
		schema["format"] = "email"
		lines = append(lines, fmt.Sprintf(
			`if (typeof %s === 'string' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(%s)) { issues.push({ path: %s, message: 'Invalid email address' }); }`,
			valExpr, valExpr, pathExpr,
		))
	}
	return strings.Join(lines, "\n")
}
