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

function compileSafeEvaluator(expr: string, vars: string[]): ((scope: Record<string, number>) => number) | null {
  // Strict allowlist validation so arbitrary code can never execute
  const sanitized = expr.replace(/\s+/g, '');
  if (!/^[a-zA-Z0-9_+\-*/().,**]+$/.test(sanitized)) return null;
  if (/\b(?:window|document|globalThis|Function|eval|process|require|import|fetch)\b/.test(expr)) return null;

  try {
    const mathPrelude =
      'const { sin, cos, tan, asin, acos, atan, sinh, cosh, tanh, exp, log, sqrt, abs, pow, min, max, PI: pi, E: e } = Math;\n';
    const destructure = vars.length > 0 ? `const { ${vars.join(', ')} } = scope;\n` : '';
    const fn = new Function('scope', `${mathPrelude}${destructure}return (${expr});`) as (s: Record<string, number>) => number;
    return fn;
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
