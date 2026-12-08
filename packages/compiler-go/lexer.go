package main

import (
	"strings"
	"unicode"
)

type TokenKind int

const (
	TokEOF TokenKind = iota
	TokIdent
	TokString
	TokNumber
	TokAt       // @
	TokLParen   // (
	TokRParen   // )
	TokLBrace   // {
	TokRBrace   // }
	TokLBracket // [
	TokRBracket // ]
	TokLAngle   // <
	TokRAngle   // >
	TokColon    // :
	TokSemi     // ;
	TokComma    // ,
	TokDot      // .
	TokQuestion // ?
	TokPipe     // |
	TokAmp      // &
	TokEq       // =
	TokDocComment
	TokOther
)

type Token struct {
	Kind TokenKind
	Text string
	Line int
}

func tokenize(src string) []Token {
	var tokens []Token
	n := len(src)
	i := 0
	line := 1

	for i < n {
		ch := src[i]

		// Whitespace
		if ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n' {
			if ch == '\n' {
				line++
			}
			i++
			continue
		}

		// Line comment
		if ch == '/' && i+1 < n && src[i+1] == '/' {
			i += 2
			for i < n && src[i] != '\n' {
				i++
			}
			continue
		}

		// Block comment (preserve /** ... */ JSDoc comments for validation constraints!)
		if ch == '/' && i+1 < n && src[i+1] == '*' {
			isDoc := i+2 < n && src[i+2] == '*' && !(i+3 < n && src[i+3] == '/')
			startLine := line
			start := i
			i += 2
			for i+1 < n && !(src[i] == '*' && src[i+1] == '/') {
				if src[i] == '\n' {
					line++
				}
				i++
			}
			if i+1 < n {
				i += 2
			}
			if isDoc {
				tokens = append(tokens, Token{Kind: TokDocComment, Text: src[start:i], Line: startLine})
			}
			continue
		}

		// Strings ('...', "...", `...`)
		if ch == '\'' || ch == '"' || ch == '`' {
			quote := ch
			startLine := line
			i++
			var sb strings.Builder
			for i < n && src[i] != quote {
				if src[i] == '\\' && i+1 < n {
					next := src[i+1]
					switch next {
					case 'n':
						sb.WriteByte('\n')
					case 't':
						sb.WriteByte('\t')
					case 'r':
						sb.WriteByte('\r')
					default:
						sb.WriteByte(next)
					}
					i += 2
					continue
				}
				if src[i] == '\n' {
					line++
				}
				sb.WriteByte(src[i])
				i++
			}
			if i < n {
				i++ // consume closing quote
			}
			tokens = append(tokens, Token{Kind: TokString, Text: sb.String(), Line: startLine})
			continue
		}

		// Numbers (supports underscores like 10_000 and decimals)
		if ch >= '0' && ch <= '9' {
			start := i
			for i < n && ((src[i] >= '0' && src[i] <= '9') || src[i] == '_' || src[i] == '.') {
				i++
			}
			clean := strings.ReplaceAll(src[start:i], "_", "")
			tokens = append(tokens, Token{Kind: TokNumber, Text: clean, Line: line})
			continue
		}

		// Identifiers
		if isIdentStart(rune(ch)) {
			start := i
			for i < n && isIdentPart(rune(src[i])) {
				i++
			}
			tokens = append(tokens, Token{Kind: TokIdent, Text: src[start:i], Line: line})
			continue
		}

		// Punctuation
		switch ch {
		case '@':
			tokens = append(tokens, Token{Kind: TokAt, Text: "@", Line: line})
		case '(':
			tokens = append(tokens, Token{Kind: TokLParen, Text: "(", Line: line})
		case ')':
			tokens = append(tokens, Token{Kind: TokRParen, Text: ")", Line: line})
		case '{':
			tokens = append(tokens, Token{Kind: TokLBrace, Text: "{", Line: line})
		case '}':
			tokens = append(tokens, Token{Kind: TokRBrace, Text: "}", Line: line})
		case '[':
			tokens = append(tokens, Token{Kind: TokLBracket, Text: "[", Line: line})
		case ']':
			tokens = append(tokens, Token{Kind: TokRBracket, Text: "]", Line: line})
		case '<':
			tokens = append(tokens, Token{Kind: TokLAngle, Text: "<", Line: line})
		case '>':
			tokens = append(tokens, Token{Kind: TokRAngle, Text: ">", Line: line})
		case ':':
			tokens = append(tokens, Token{Kind: TokColon, Text: ":", Line: line})
		case ';':
			tokens = append(tokens, Token{Kind: TokSemi, Text: ";", Line: line})
		case ',':
			tokens = append(tokens, Token{Kind: TokComma, Text: ",", Line: line})
		case '.':
			tokens = append(tokens, Token{Kind: TokDot, Text: ".", Line: line})
		case '?':
			tokens = append(tokens, Token{Kind: TokQuestion, Text: "?", Line: line})
		case '|':
			tokens = append(tokens, Token{Kind: TokPipe, Text: "|", Line: line})
		case '&':
			tokens = append(tokens, Token{Kind: TokAmp, Text: "&", Line: line})
		case '=':
			tokens = append(tokens, Token{Kind: TokEq, Text: "=", Line: line})
		default:
			tokens = append(tokens, Token{Kind: TokOther, Text: string(ch), Line: line})
		}
		i++
	}

	tokens = append(tokens, Token{Kind: TokEOF, Line: line})
	return tokens
}

func isIdentStart(r rune) bool {
	return unicode.IsLetter(r) || r == '_' || r == '$'
}

func isIdentPart(r rune) bool {
	return unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' || r == '$'
}
