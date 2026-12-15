export interface MathVerificationResult {
  ok: boolean;
  verificationType: 'equality' | 'expression' | 'unparsed';
  symbolicEquivalent: boolean | null;
  simplifiedDifference?: string;
  simplified?: string;
  parsed?: string;
  symbols: string[];
  numericValue?: number | null;
  samplesTested?: number;
  maxResidual?: number;
  disclaimer: string;
  error?: string;
}

function preprocessLatexToJs(raw: string): string {
  let s = raw.trim();
  // Convert common LaTeX constructs into standard math expressions
  s = s.replace(/\\left|\\right/g, '');
  s = s.replace(/\\cdot|\\times/g, '*');
  s = s.replace(/\\div/g, '/');
  s = s.replace(/\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, '(($1)/($2))');
  s = s.replace(/\\sqrt\s*\{([^{}]+)\}/g, 'sqrt($1)');
  for (const fn of ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'exp', 'log', 'ln', 'abs']) {
    s = s.replace(new RegExp(`\\\\${fn}\\b`, 'g'), fn === 'ln' ? 'log' : fn);
  }
  s = s.replace(/\\pi\b/g, 'pi');
  s = s.replace(/\^/g, '**');
  s = s.replace(/\{([^{}]+)\}/g, '($1)');
  // Insert implicit multiplication: 2x -> 2*x, )( -> )*(, 2( -> 2*(, x( -> x*( (except known fns)
  s = s.replace(/(\d)([a-zA-Z(])/g, '$1*$2');
  s = s.replace(/(\))(\()/g, '$1*$2');
  s = s.replace(/(\))([a-zA-Z0-9])/g, '$1*$2');
  return s;
}

const KNOWN_FUNCS = new Set(['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'exp', 'log', 'sqrt', 'abs', 'pow', 'min', 'max', 'pi', 'e']);

function extractVariables(expr: string): string[] {
  const tokens = expr.match(/\b[a-zA-Z_][a-zA-Z0-9_]*\b/g) || [];
  return Array.from(new Set(tokens.filter((t) => !KNOWN_FUNCS.has(t)))).sort();
}

type Token =
  | { type: 'num'; value: number }
  | { type: 'id'; value: string }
  | { type: 'op'; value: string }
  | { type: 'paren'; value: '(' | ')' }
  | { type: 'comma' };

const MATH_FN_MAP: Record<string, (...args: number[]) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  exp: Math.exp,
  log: Math.log,
  sqrt: Math.sqrt,
  abs: Math.abs,
  pow: Math.pow,
  min: Math.min,
  max: Math.max
};

const MATH_CONST_MAP: Record<string, number> = {
  pi: Math.PI,
  e: Math.E
};

function tokenizeMathExpr(expr: string): Token[] | null {
  if (!expr || expr.length > 1000) return null;
  const sanitized = expr.replace(/\s+/g, '');
  if (!/^[a-zA-Z0-9_+\-*/().,]+$/.test(sanitized)) return null;
  // Reject any dot that is not strictly a decimal point between two digits (blocks all property access)
  if (/(?:^|[^\d])\.|\.(?:[^\d]|$)/.test(sanitized)) return null;

  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch >= '0' && ch <= '9') {
      let end = i;
      let dots = 0;
      while (end < expr.length && ((expr[end] >= '0' && expr[end] <= '9') || expr[end] === '.')) {
        if (expr[end] === '.') dots++;
        if (dots > 1) return null;
        end++;
      }
      const num = Number(expr.slice(i, end));
      if (!Number.isFinite(num)) return null;
      tokens.push({ type: 'num', value: num });
      i = end;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let end = i;
      while (end < expr.length && /[a-zA-Z0-9_]/.test(expr[end])) end++;
      const id = expr.slice(i, end);
      if (id.startsWith('__')) return null;
      tokens.push({ type: 'id', value: id });
      i = end;
      continue;
    }
    if (ch === '*' && expr[i + 1] === '*') {
      tokens.push({ type: 'op', value: '**' });
      i += 2;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ type: 'paren', value: ch });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma' });
      i++;
      continue;
    }
    return null;
  }
  return tokens;
}

type EvalNode = (scope: Record<string, number>) => number;

function compileSafeEvaluator(expr: string, _vars: string[]): ((scope: Record<string, number>) => number) | null {
  const tokens = tokenizeMathExpr(expr);
  if (!tokens || tokens.length === 0) return null;

  let pos = 0;
  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token | undefined => tokens[pos++];

  function parseExpression(): EvalNode {
    let left = parseTerm();
    while (true) {
      const tok = peek();
      if (!tok || tok.type !== 'op' || (tok.value !== '+' && tok.value !== '-')) break;
      consume();
      const right = parseTerm();
      const prev = left;
      left = tok.value === '+' ? (s) => prev(s) + right(s) : (s) => prev(s) - right(s);
    }
    return left;
  }

  function parseTerm(): EvalNode {
    let left = parseUnary();
    while (true) {
      const tok = peek();
      if (!tok || tok.type !== 'op' || (tok.value !== '*' && tok.value !== '/')) break;
      consume();
      const right = parseUnary();
      const prev = left;
      left = tok.value === '*' ? (s) => prev(s) * right(s) : (s) => prev(s) / right(s);
    }
    return left;
  }

  function parseUnary(): EvalNode {
    const tok = peek();
    if (tok && tok.type === 'op' && (tok.value === '+' || tok.value === '-')) {
      consume();
      const inner = parseUnary();
      return tok.value === '-' ? (s) => -inner(s) : inner;
    }
    return parsePower();
  }

  function parsePower(): EvalNode {
    const base = parsePrimary();
    const tok = peek();
    if (tok && tok.type === 'op' && tok.value === '**') {
      consume();
      const exponent = parseUnary();
      return (s) => Math.pow(base(s), exponent(s));
    }
    return base;
  }

  function parsePrimary(): EvalNode {
    const tok = peek();
    if (!tok) throw new Error('Unexpected end of expression');
    if (tok.type === 'num') {
      consume();
      return () => tok.value;
    }
    if (tok.type === 'paren' && tok.value === '(') {
      consume();
      const inner = parseExpression();
      const close = consume();
      if (!close || close.type !== 'paren' || close.value !== ')') {
        throw new Error('Missing closing parenthesis');
      }
      return inner;
    }
    if (tok.type === 'id') {
      consume();
      const name = tok.value;
      const nextTok = peek();
      if (nextTok && nextTok.type === 'paren' && nextTok.value === '(') {
        const fn = MATH_FN_MAP[name];
        if (!fn) throw new Error(`Unsupported function: ${name}`);
        consume();
        const args: EvalNode[] = [];
        const maybeClose = peek();
        if (!(maybeClose && maybeClose.type === 'paren' && maybeClose.value === ')')) {
          args.push(parseExpression());
          while (peek()?.type === 'comma') {
            consume();
            args.push(parseExpression());
          }
        }
        const close = consume();
        if (!close || close.type !== 'paren' || close.value !== ')') {
          throw new Error('Missing closing parenthesis in function call');
        }
        if (args.length === 0) throw new Error('Function requires at least one argument');
        return (s) => fn(...args.map((a) => a(s)));
      }
      if (Object.prototype.hasOwnProperty.call(MATH_CONST_MAP, name)) {
        const c = MATH_CONST_MAP[name];
        return () => c;
      }
      return (s) => {
        if (!Object.prototype.hasOwnProperty.call(s, name)) return Number.NaN;
        return Number(s[name]);
      };
    }
    throw new Error('Unexpected token');
  }

  try {
    const ast = parseExpression();
    if (pos !== tokens.length) return null;
    return ast;
  } catch {
    return null;
  }
}

export function verifyEquationLocally(
  rawExpr: string,
  substitutions?: Record<string, number> | null
): MathVerificationResult {
  const disclaimer =
    'Randomized multi-point numerical equivalence check (not a formal symbolic or theorem proof).';

  if (!rawExpr || !rawExpr.trim()) {
    return { ok: false, verificationType: 'unparsed', symbolicEquivalent: null, symbols: [], error: 'Empty expression.', disclaimer };
  }

  const eqParts = rawExpr.split('=');
  if (eqParts.length === 2) {
    const lhsRaw = preprocessLatexToJs(eqParts[0]);
    const rhsRaw = preprocessLatexToJs(eqParts[1]);
    const vars = Array.from(new Set([...extractVariables(lhsRaw), ...extractVariables(rhsRaw)])).sort();
    const lhsFn = compileSafeEvaluator(lhsRaw, vars);
    const rhsFn = compileSafeEvaluator(rhsRaw, vars);
    if (!lhsFn || !rhsFn) {
      return {
        ok: true,
        verificationType: 'unparsed',
        symbolicEquivalent: null,
        symbols: vars,
        error: 'Expression contains unsupported syntax for browser evaluation.',
        disclaimer
      };
    }

    const testPoints: Record<string, number>[] = [];
    if (substitutions && Object.keys(substitutions).length > 0) {
      testPoints.push(substitutions);
    } else {
      const seeds = [0.73, 1.41, 2.37, 3.19, -0.89, -1.73, 4.12, 0.25];
      for (let i = 0; i < seeds.length; i++) {
        const pt: Record<string, number> = {};
        vars.forEach((v, vi) => {
          pt[v] = seeds[(i + vi * 3) % seeds.length];
        });
        testPoints.push(pt);
      }
    }

    let maxDiff = 0;
    let validSamples = 0;
    for (const pt of testPoints) {
      try {
        const l = Number(lhsFn(pt));
        const r = Number(rhsFn(pt));
        if (Number.isFinite(l) && Number.isFinite(r)) {
          validSamples++;
          maxDiff = Math.max(maxDiff, Math.abs(l - r));
        }
      } catch {
        // skip singular point
      }
    }

    if (validSamples === 0) {
      return {
        ok: true,
        verificationType: 'unparsed',
        symbolicEquivalent: null,
        symbols: vars,
        error: 'Could not evaluate expression at test points.',
        disclaimer
      };
    }

    const equivalent = maxDiff < 1e-9;
    return {
      ok: true,
      verificationType: 'equality',
      symbolicEquivalent: equivalent,
      simplifiedDifference: equivalent ? '0' : `max |LHS - RHS| ≈ ${maxDiff.toExponential(3)}`,
      symbols: vars,
      samplesTested: validSamples,
      maxResidual: maxDiff,
      numericValue: substitutions ? Number(lhsFn(substitutions)) : null,
      disclaimer
    };
  }

  // Single expression evaluation
  const parsed = preprocessLatexToJs(rawExpr);
  const vars = extractVariables(parsed);
  const fn = compileSafeEvaluator(parsed, vars);
  if (!fn) {
    return {
      ok: true,
      verificationType: 'unparsed',
      symbolicEquivalent: null,
      symbols: vars,
      error: 'Could not parse expression.',
      disclaimer
    };
  }

  let numericValue: number | null = null;
  if (vars.length === 0 || (substitutions && vars.every((v) => v in substitutions))) {
    try {
      const val = Number(fn(substitutions || {}));
      if (Number.isFinite(val)) numericValue = val;
    } catch {
      numericValue = null;
    }
  }

  return {
    ok: true,
    verificationType: 'expression',
    symbolicEquivalent: null,
    parsed,
    simplified: parsed,
    symbols: vars,
    numericValue,
    disclaimer
  };
}
