package main

import (
	"strconv"
	"strings"
)

// TypeExpr represents a parsed TypeScript type expression.
type TypeKind int

const (
	TypeNamed TypeKind = iota
	TypeStringLit
	TypeNumberLit
	TypeBoolLit
	TypeArray
	TypeUnion
	TypeIntersection
	TypeObject
)

type PropConstraints struct {
	MinLength *int
	MaxLength *int
	Minimum   *float64
	Maximum   *float64
	Integer   bool
	Format    string // e.g. "email"
	MinItems  *int
}

type TypeProp struct {
	Name        string
	Optional    bool
	Type        *TypeExpr
	Constraints *PropConstraints
}

type TypeExpr struct {
	Kind     TypeKind
	Name     string      // for TypeNamed (e.g., string, number, CreateOrderInput, Promise, Body)
	Args     []*TypeExpr // generic arguments
	StrVal   string      // for TypeStringLit
	NumVal   float64     // for TypeNumberLit
	BoolVal  bool        // for TypeBoolLit
	Elem     *TypeExpr   // for TypeArray
	Members  []*TypeExpr // for TypeUnion
	Props    []TypeProp  // for TypeObject
}

type DecoratorAST struct {
	Name       string
	StringArgs []string
	NumberArgs []float64
	IdentArgs  []string
	ObjProps   map[string]any // string | float64 | bool
}

type ParamAST struct {
	Name     string
	Optional bool
	Type     *TypeExpr
}

type MethodAST struct {
	Name       string
	Decorators []DecoratorAST
	Params     []ParamAST
	ReturnType *TypeExpr
}

type ClassAST struct {
	Name        string
	Decorators  []DecoratorAST
	Implements  []string
	CtorParams  []ParamAST
	Methods     []MethodAST
}

type FileAST struct {
	FilePath    string
	Interfaces  map[string]*TypeExpr
	TypeAliases map[string]*TypeExpr
	Classes     []ClassAST
}

type parser struct {
	tokens []Token
	pos    int
}

func parseFile(filePath, src string) *FileAST {
	p := &parser{tokens: tokenize(src)}
	ast := &FileAST{
		FilePath:    filePath,
		Interfaces:  make(map[string]*TypeExpr),
		TypeAliases: make(map[string]*TypeExpr),
	}

	var pendingDecs []DecoratorAST

	for !p.atEOF() {
		tok := p.peek()

		if tok.Kind == TokDocComment {
			p.advance()
			continue
		}

		if tok.Kind == TokAt {
			pendingDecs = append(pendingDecs, p.parseDecorator())
			continue
		}

		if tok.Kind == TokIdent {
			switch tok.Text {
			case "export", "default", "declare", "abstract":
				p.advance()
				continue
			case "interface":
				pendingDecs = nil
				name, typ := p.parseInterface()
				if name != "" {
					ast.Interfaces[name] = typ
				}
				continue
			case "type":
				pendingDecs = nil
				name, typ := p.parseTypeAlias()
				if name != "" && typ != nil {
					ast.TypeAliases[name] = typ
				}
				continue
			case "enum":
				pendingDecs = nil
				name, typ := p.parseEnum()
				if name != "" && typ != nil {
					ast.TypeAliases[name] = typ
				}
				continue
			case "class":
				cls := p.parseClass(pendingDecs)
				pendingDecs = nil
				if cls.Name != "" {
					ast.Classes = append(ast.Classes, cls)
				}
				continue
			}
		}

		// Any other top-level token resets pending decorators if we hit a statement
		if tok.Kind == TokSemi {
			pendingDecs = nil
		}
		p.advance()
	}

	return ast
}

func (p *parser) atEOF() bool {
	return p.pos >= len(p.tokens) || p.tokens[p.pos].Kind == TokEOF
}

func (p *parser) peek() Token {
	if p.pos >= len(p.tokens) {
		return Token{Kind: TokEOF}
	}
	return p.tokens[p.pos]
}

func (p *parser) peekAt(offset int) Token {
	idx := p.pos + offset
	if idx < 0 || idx >= len(p.tokens) {
		return Token{Kind: TokEOF}
	}
	return p.tokens[idx]
}

func (p *parser) advance() Token {
	t := p.peek()
	if p.pos < len(p.tokens) {
		p.pos++
	}
	return t
}

func (p *parser) match(kind TokenKind) bool {
	if p.peek().Kind == kind {
		p.advance()
		return true
	}
	return false
}

func (p *parser) parseDecorator() DecoratorAST {
	p.match(TokAt)
	name := p.advance().Text
	dec := DecoratorAST{
		Name:     name,
		ObjProps: make(map[string]any),
	}

	if !p.match(TokLParen) {
		return dec
	}

	depth := 1
	for !p.atEOF() && depth > 0 {
		tok := p.peek()
		if tok.Kind == TokRParen {
			p.advance()
			depth--
			break
		}
		if tok.Kind == TokString && depth == 1 {
			dec.StringArgs = append(dec.StringArgs, tok.Text)
			p.advance()
			p.match(TokComma)
			continue
		}
		if tok.Kind == TokNumber && depth == 1 {
			if f, err := strconv.ParseFloat(tok.Text, 64); err == nil {
				dec.NumberArgs = append(dec.NumberArgs, f)
			}
			p.advance()
			p.match(TokComma)
			continue
		}
		if tok.Kind == TokIdent && depth == 1 {
			dec.IdentArgs = append(dec.IdentArgs, tok.Text)
			p.advance()
			p.match(TokComma)
			continue
		}
		if tok.Kind == TokLBrace && depth == 1 {
			p.parseObjLiteralInto(dec.ObjProps)
			p.match(TokComma)
			continue
		}
		if tok.Kind == TokLParen {
			depth++
		}
		p.advance()
	}
	return dec
}

func (p *parser) parseObjLiteralInto(target map[string]any) {
	p.match(TokLBrace)
	for !p.atEOF() && p.peek().Kind != TokRBrace {
		keyTok := p.advance()
		if keyTok.Kind != TokIdent && keyTok.Kind != TokString {
			continue
		}
		if !p.match(TokColon) {
			continue
		}
		valTok := p.peek()
		switch valTok.Kind {
		case TokString:
			target[keyTok.Text] = valTok.Text
			p.advance()
		case TokNumber:
			if f, err := strconv.ParseFloat(valTok.Text, 64); err == nil {
				target[keyTok.Text] = f
			}
			p.advance()
		case TokLBracket:
			// Parse array literals like permissions: ['inventory.read', 'inventory.write']
			p.advance()
			var arr []any
			for !p.atEOF() && p.peek().Kind != TokRBracket {
				et := p.peek()
				switch et.Kind {
				case TokString:
					arr = append(arr, et.Text)
					p.advance()
				case TokNumber:
					if f, err := strconv.ParseFloat(et.Text, 64); err == nil {
						arr = append(arr, f)
					}
					p.advance()
				case TokIdent:
					if et.Text == "true" {
						arr = append(arr, true)
					} else if et.Text == "false" {
						arr = append(arr, false)
					}
					p.advance()
				default:
					p.advance()
				}
				p.match(TokComma)
			}
			p.match(TokRBracket)
			target[keyTok.Text] = arr
		case TokIdent:
			if valTok.Text == "true" {
				target[keyTok.Text] = true
				p.advance()
			} else if valTok.Text == "false" {
				target[keyTok.Text] = false
				p.advance()
			} else {
				p.skipUntilCommaOrRBrace()
			}
		default:
			p.skipUntilCommaOrRBrace()
		}
		p.match(TokComma)
	}
	p.match(TokRBrace)
}

func (p *parser) skipUntilCommaOrRBrace() {
	depth := 0
	for !p.atEOF() {
		k := p.peek().Kind
		if depth == 0 && (k == TokComma || k == TokRBrace) {
			return
		}
		if k == TokLParen || k == TokLBrace || k == TokLBracket {
			depth++
		} else if k == TokRParen || k == TokRBrace || k == TokRBracket {
			depth--
		}
		p.advance()
	}
}

func (p *parser) parseInterface() (string, *TypeExpr) {
	p.advance() // consume "interface"
	name := p.advance().Text

	// Skip optional generics / extends until '{'
	for !p.atEOF() && p.peek().Kind != TokLBrace {
		p.advance()
	}
	if p.peek().Kind != TokLBrace {
		return "", nil
	}
	obj := p.parseObjectType()
	return name, obj
}

func (p *parser) parseTypeAlias() (string, *TypeExpr) {
	p.advance() // consume "type"
	name := p.advance().Text
	// Skip optional generic params <T>
	if p.peek().Kind == TokLAngle {
		p.skipBalanced(TokLAngle, TokRAngle)
	}
	if !p.match(TokEq) {
		return "", nil
	}
	typ := p.parseTypeExpr()
	p.match(TokSemi)
	return name, typ
}

func (p *parser) parseEnum() (string, *TypeExpr) {
	p.advance() // consume "enum"
	name := p.advance().Text
	if !p.match(TokLBrace) {
		return "", nil
	}
	var members []*TypeExpr
	nextAutoNum := 0.0
	for !p.atEOF() && p.peek().Kind != TokRBrace {
		if p.peek().Kind != TokIdent && p.peek().Kind != TokString {
			p.advance()
			continue
		}
		p.advance() // member name
		if p.match(TokEq) {
			valTok := p.peek()
			if valTok.Kind == TokString {
				p.advance()
				members = append(members, &TypeExpr{Kind: TypeStringLit, StrVal: valTok.Text})
			} else if valTok.Kind == TokNumber {
				p.advance()
				f, _ := strconv.ParseFloat(valTok.Text, 64)
				members = append(members, &TypeExpr{Kind: TypeNumberLit, NumVal: f})
				nextAutoNum = f + 1
			} else {
				p.advance()
			}
		} else {
			members = append(members, &TypeExpr{Kind: TypeNumberLit, NumVal: nextAutoNum})
			nextAutoNum++
		}
		p.match(TokComma)
	}
	p.match(TokRBrace)
	if len(members) == 0 {
		return "", nil
	}
	return name, &TypeExpr{Kind: TypeUnion, Members: members}
}

func (p *parser) parseTypeExpr() *TypeExpr {
	p.match(TokPipe)
	first := p.parseIntersectionType()
	if p.peek().Kind != TokPipe {
		return first
	}
	members := []*TypeExpr{first}
	for p.match(TokPipe) {
		members = append(members, p.parseIntersectionType())
	}
	return &TypeExpr{Kind: TypeUnion, Members: members}
}

func (p *parser) parseIntersectionType() *TypeExpr {
	p.match(TokAmp)
	first := p.parsePrimaryType()
	if p.peek().Kind != TokAmp {
		return first
	}
	members := []*TypeExpr{first}
	for p.match(TokAmp) {
		members = append(members, p.parsePrimaryType())
	}
	return &TypeExpr{Kind: TypeIntersection, Members: members}
}

func (p *parser) parsePrimaryType() *TypeExpr {
	var base *TypeExpr
	tok := p.peek()

	switch tok.Kind {
	case TokLBrace:
		base = p.parseObjectType()
	case TokLParen:
		p.advance()
		base = p.parseTypeExpr()
		p.match(TokRParen)
	case TokString:
		p.advance()
		base = &TypeExpr{Kind: TypeStringLit, StrVal: tok.Text}
	case TokNumber:
		p.advance()
		f, _ := strconv.ParseFloat(tok.Text, 64)
		base = &TypeExpr{Kind: TypeNumberLit, NumVal: f}
	case TokIdent:
		p.advance()
		if tok.Text == "true" {
			base = &TypeExpr{Kind: TypeBoolLit, BoolVal: true}
		} else if tok.Text == "false" {
			base = &TypeExpr{Kind: TypeBoolLit, BoolVal: false}
		} else if tok.Text == "readonly" {
			base = p.parsePrimaryType()
		} else {
			name := tok.Text
			// Handle qualified names like Foo.Bar
			for p.match(TokDot) && p.peek().Kind == TokIdent {
				name += "." + p.advance().Text
			}
			var args []*TypeExpr
			if p.match(TokLAngle) {
				for !p.atEOF() && p.peek().Kind != TokRAngle {
					args = append(args, p.parseTypeExpr())
					if !p.match(TokComma) {
						break
					}
				}
				p.match(TokRAngle)
			}
			if name == "Array" && len(args) == 1 {
				base = &TypeExpr{Kind: TypeArray, Elem: args[0]}
			} else {
				base = &TypeExpr{Kind: TypeNamed, Name: name, Args: args}
			}
		}
	default:
		p.advance()
		base = &TypeExpr{Kind: TypeNamed, Name: "unknown"}
	}

	// Suffix array notation T[][]
	for p.peek().Kind == TokLBracket && p.peekAt(1).Kind == TokRBracket {
		p.advance()
		p.advance()
		base = &TypeExpr{Kind: TypeArray, Elem: base}
	}

	return base
}

func parseDocConstraints(doc string) *PropConstraints {
	if doc == "" {
		return nil
	}
	c := &PropConstraints{}
	hasAny := false
	// Clean comment delimiters and asterisks
	cleaned := strings.ReplaceAll(doc, "/**", " ")
	cleaned = strings.ReplaceAll(cleaned, "*/", " ")
	cleaned = strings.ReplaceAll(cleaned, "*", " ")
	fields := strings.Fields(cleaned)
	for i := 0; i < len(fields); i++ {
		switch fields[i] {
		case "@nonEmpty":
			v := 1
			c.MinLength = &v
			hasAny = true
		case "@minLength":
			if i+1 < len(fields) {
				if n, err := strconv.Atoi(fields[i+1]); err == nil {
					c.MinLength = &n
					hasAny = true
					i++
				}
			}
		case "@maxLength":
			if i+1 < len(fields) {
				if n, err := strconv.Atoi(fields[i+1]); err == nil {
					c.MaxLength = &n
					hasAny = true
					i++
				}
			}
		case "@minimum", "@min":
			if i+1 < len(fields) {
				if f, err := strconv.ParseFloat(fields[i+1], 64); err == nil {
					c.Minimum = &f
					hasAny = true
					i++
				}
			}
		case "@maximum", "@max":
			if i+1 < len(fields) {
				if f, err := strconv.ParseFloat(fields[i+1], 64); err == nil {
					c.Maximum = &f
					hasAny = true
					i++
				}
			}
		case "@integer", "@int":
			c.Integer = true
			hasAny = true
		case "@minItems":
			if i+1 < len(fields) {
				if n, err := strconv.Atoi(fields[i+1]); err == nil {
					c.MinItems = &n
					hasAny = true
					i++
				}
			}
		case "@format":
			if i+1 < len(fields) {
				c.Format = fields[i+1]
				hasAny = true
				i++
			}
		case "@email":
			c.Format = "email"
			hasAny = true
		}
	}
	if !hasAny {
		return nil
	}
	return c
}

func (p *parser) parseObjectType() *TypeExpr {
	p.match(TokLBrace)
	obj := &TypeExpr{Kind: TypeObject}
	var pendingDoc string

	for !p.atEOF() && p.peek().Kind != TokRBrace {
		if p.peek().Kind == TokDocComment {
			pendingDoc = p.advance().Text
			continue
		}
		if p.peek().Kind == TokIdent && p.peek().Text == "readonly" {
			p.advance()
		}
		if p.peek().Kind != TokIdent && p.peek().Kind != TokString {
			p.advance()
			continue
		}
		propName := p.advance().Text
		opt := p.match(TokQuestion)

		// Interface method signature: foo(...): Ret; -> skip safely
		if p.peek().Kind == TokLParen {
			pendingDoc = ""
			p.skipBalanced(TokLParen, TokRParen)
			if p.match(TokColon) {
				_ = p.parseTypeExpr()
			}
			p.match(TokSemi)
			p.match(TokComma)
			continue
		}

		if !p.match(TokColon) {
			pendingDoc = ""
			p.match(TokSemi)
			p.match(TokComma)
			continue
		}
		propType := p.parseTypeExpr()
		obj.Props = append(obj.Props, TypeProp{
			Name:        propName,
			Optional:    opt,
			Type:        propType,
			Constraints: parseDocConstraints(pendingDoc),
		})
		pendingDoc = ""
		p.match(TokSemi)
		p.match(TokComma)
	}
	p.match(TokRBrace)
	return obj
}

func (p *parser) parseClass(decs []DecoratorAST) ClassAST {
	p.advance() // consume "class"
	cls := ClassAST{
		Name:       p.advance().Text,
		Decorators: decs,
	}

	// Skip optional generics <T>
	if p.peek().Kind == TokLAngle {
		p.skipBalanced(TokLAngle, TokRAngle)
	}

	// Parse optional extends / implements until '{'
	for !p.atEOF() && p.peek().Kind != TokLBrace {
		if p.peek().Kind == TokIdent && p.peek().Text == "implements" {
			p.advance()
			for !p.atEOF() && p.peek().Kind != TokLBrace {
				if p.peek().Kind == TokIdent {
					iface := p.advance().Text
					if p.peek().Kind == TokLAngle {
						p.skipBalanced(TokLAngle, TokRAngle)
					}
					cls.Implements = append(cls.Implements, iface)
				}
				if !p.match(TokComma) {
					break
				}
			}
		} else {
			p.advance()
		}
	}

	if !p.match(TokLBrace) {
		return cls
	}

	// Parse class body
	var memberDecs []DecoratorAST
	for !p.atEOF() && p.peek().Kind != TokRBrace {
		tok := p.peek()

		if tok.Kind == TokDocComment {
			p.advance()
			continue
		}

		if tok.Kind == TokAt {
			memberDecs = append(memberDecs, p.parseDecorator())
			continue
		}

		if tok.Kind == TokIdent {
			switch tok.Text {
			case "public", "private", "protected", "readonly", "static", "async", "abstract", "override":
				p.advance()
				continue
			case "constructor":
				p.advance()
				memberDecs = nil
				cls.CtorParams = p.parseParamList()
				if p.peek().Kind == TokLBrace {
					p.skipBalanced(TokLBrace, TokRBrace)
				}
				continue
			}

			// Method: name(...): ReturnType { ... } or abstract name(...): ReturnType;
			memberName := p.advance().Text
			if p.peek().Kind == TokLAngle {
				p.skipBalanced(TokLAngle, TokRAngle)
			}
			if p.peek().Kind == TokLParen {
				params := p.parseParamList()
				var retType *TypeExpr
				if p.match(TokColon) {
					retType = p.parseTypeExpr()
				}
				if p.peek().Kind == TokLBrace {
					p.skipBalanced(TokLBrace, TokRBrace)
				} else {
					p.match(TokSemi)
				}
				cls.Methods = append(cls.Methods, MethodAST{
					Name:       memberName,
					Decorators: memberDecs,
					Params:     params,
					ReturnType: retType,
				})
				memberDecs = nil
				continue
			}

			// Property field -> skip to ';'
			memberDecs = nil
			p.skipFieldToSemi()
			continue
		}

		if tok.Kind == TokSemi {
			memberDecs = nil
		}
		p.advance()
	}

	p.match(TokRBrace)
	return cls
}

func (p *parser) parseParamList() []ParamAST {
	var params []ParamAST
	if !p.match(TokLParen) {
		return params
	}
	for !p.atEOF() && p.peek().Kind != TokRParen {
		// Skip parameter modifiers / decorators
		if p.peek().Kind == TokAt {
			_ = p.parseDecorator()
			continue
		}
		for p.peek().Kind == TokIdent && (p.peek().Text == "private" || p.peek().Text == "public" || p.peek().Text == "protected" || p.peek().Text == "readonly") {
			p.advance()
		}
		if p.peek().Kind != TokIdent {
			p.advance()
			continue
		}
		name := p.advance().Text
		opt := p.match(TokQuestion)
		var typ *TypeExpr
		if p.match(TokColon) {
			typ = p.parseTypeExpr()
		}
		// Skip default initializer `= ...`
		if p.match(TokEq) {
			depth := 0
			for !p.atEOF() {
				k := p.peek().Kind
				if depth == 0 && (k == TokComma || k == TokRParen) {
					break
				}
				if k == TokLParen || k == TokLBrace || k == TokLBracket {
					depth++
				} else if k == TokRParen || k == TokRBrace || k == TokRBracket {
					depth--
				}
				p.advance()
			}
		}
		params = append(params, ParamAST{Name: name, Optional: opt, Type: typ})
		p.match(TokComma)
	}
	p.match(TokRParen)
	return params
}

func (p *parser) skipFieldToSemi() {
	depth := 0
	for !p.atEOF() {
		k := p.peek().Kind
		if depth == 0 && k == TokSemi {
			p.advance()
			return
		}
		if depth == 0 && k == TokRBrace {
			return
		}
		if k == TokLParen || k == TokLBrace || k == TokLBracket {
			depth++
		} else if k == TokRParen || k == TokRBrace || k == TokRBracket {
			depth--
		}
		p.advance()
	}
}

func (p *parser) skipBalanced(open, close TokenKind) {
	if !p.match(open) {
		return
	}
	depth := 1
	for !p.atEOF() && depth > 0 {
		k := p.advance().Kind
		if k == open {
			depth++
		} else if k == close {
			depth--
		}
	}
}
