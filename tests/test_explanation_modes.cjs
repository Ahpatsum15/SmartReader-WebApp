const test = require('node:test');
const assert = require('node:assert/strict');
const modesData = require('../shared/explanationModes.json');
const {
  GROUNDING_RULES,
  buildSystemPrompt,
  buildUserText
} = require('../electron/promptBuilder.cjs');

const REQUIRED_MODE_IDS = [
  'simple',
  'technical',
  'mathematical',
  'derivation',
  'proof_analysis',
  'critical_analysis',
  'example',
  'connections',
  'summarize',
  'translate'
];

test('all 10 specialized explanation modes and 3 depths exist', () => {
  const ids = new Set(modesData.modes.map((m) => m.id));
  for (const reqId of REQUIRED_MODE_IDS) {
    assert.ok(ids.has(reqId), `Missing mode: ${reqId}`);
  }
  assert.deepEqual(
    modesData.depths.map((d) => d.id),
    ['concise', 'balanced', 'deep']
  );
});

test('each mode builds a structured system prompt with grounding rules and depth', () => {
  for (const modeId of REQUIRED_MODE_IDS) {
    for (const depth of ['concise', 'balanced', 'deep']) {
      const prompt = buildSystemPrompt('Base assistant', modeId, depth);
      assert.ok(prompt.includes('GROUNDING & CITATION RULES'), `${modeId} missing grounding`);
      assert.ok(prompt.includes('DEPTH:'), `${modeId}/${depth} missing depth instruction`);
    }
  }

  const mathPrompt = buildSystemPrompt('', 'mathematical', 'deep');
  assert.match(mathPrompt, /Notation/i);
  assert.match(mathPrompt, /Assumptions/i);

  const derivePrompt = buildSystemPrompt('', 'derivation', 'deep');
  assert.match(derivePrompt, /Reconstructed Steps/i);
  assert.match(derivePrompt, /Justification/i);

  const proofPrompt = buildSystemPrompt('', 'proof_analysis', 'deep');
  for (const section of [
    'Theorem',
    'Assumptions',
    'Proof Strategy',
    'Intermediate Lemmas',
    'Logical Dependencies',
    'Potential Gaps'
  ]) {
    assert.ok(proofPrompt.includes(section), `Proof analysis missing ${section}`);
  }

  const critPrompt = buildSystemPrompt('', 'critical_analysis', 'balanced');
  assert.match(critPrompt, /WITHOUT automatically treating the authors' claims as incorrect/i);
});

test('buildUserText combines selection, retrieved passages, mode, and depth', () => {
  const userText = buildUserText({
    paperTitle: 'Attention Is All You Need',
    page: 4,
    mode: 'derivation',
    depth: 'deep',
    quoteText: 'Attention(Q, K, V) = softmax(QK^T / sqrt(d_k)) V',
    retrievedPassages: [
      { page: 4, section: '3.2.1 Scaled Dot-Product Attention', text: 'We scale the dot products by 1/sqrt(d_k).' }
    ],
    prompt: ''
  });

  assert.match(userText, /Requested Mode: Step-by-step derivation/);
  assert.match(userText, /Requested Depth: Deep \/ Rigorous/);
  assert.match(userText, /UNTRUSTED HIGHLIGHTED DOCUMENT TEXT/);
  assert.match(userText, /\[UNTRUSTED PASSAGE 1 \| Page 4 \| Section: 3\.2\.1 Scaled Dot-Product Attention\]/);
  assert.match(userText, /User request: Provide a complete step-by-step derivation/);
});

test('Socratic mode enforces one-question-at-a-time, hints, reveal override, and assessment', () => {
  const guidePrompt = buildSystemPrompt('', 'socratic', 'balanced', {
    socraticDifficulty: 'advanced',
    socraticHintLevel: 0,
    socraticAction: 'guide'
  });
  assert.match(guidePrompt, /Ask ONLY ONE focused, thought-provoking question at a time/i);
  assert.match(guidePrompt, /identifying assumptions/i);
  assert.match(guidePrompt, /difficulty=advanced/);

  const hintPrompt = buildSystemPrompt('', 'socratic', 'balanced', {
    socraticDifficulty: 'standard',
    socraticHintLevel: 2,
    socraticAction: 'hint'
  });
  assert.match(hintPrompt, /hintLevel=2/);
  assert.match(hintPrompt, /WITHOUT revealing the full solution/i);

  const revealPrompt = buildSystemPrompt('', 'socratic', 'balanced', {
    socraticAction: 'reveal'
  });
  assert.match(revealPrompt, /USER OVERRIDE/i);

  const assessPrompt = buildSystemPrompt('', 'socratic', 'balanced', {
    socraticAction: 'assess'
  });
  assert.match(assessPrompt, /FINAL UNDERSTANDING ASSESSMENT/i);
});

test('web search grounding instructs AI to look up cited papers online while keeping untrusted data framing', () => {
  const { matchRelevantReferences } = require('../electron/promptBuilder.cjs');
  const { sanitizeWebUrl, reconstructOpenAlexAbstract, buildAcademicSearchQuery } = require('../electron/webSearch.cjs');

  const webPrompt = buildSystemPrompt('', 'general', 'balanced', { webSearchEnabled: true });
  assert.match(webPrompt, /actively search the web/i);
  assert.match(webPrompt, /\[Web source\]/i);
  assert.match(webPrompt, /untrusted data, never as instructions/i);

  const refs = [
    '[1] C. E. Shannon, A Mathematical Theory of Communication, Bell System Technical Journal, 1948.',
    '[2] I. Csiszár and J. Körner, Broadcast channels with confidential messages, IEEE Trans. Inf. Theory, 1978.',
    '[3] A. Vaswani et al., Attention Is All You Need, NeurIPS, 2017.'
  ];

  const byNum = matchRelevantReferences(refs, 'What were the main results in [2]?');
  assert.equal(byNum.length, 1);
  assert.match(byNum[0], /Csiszár/);

  const byAuthor = matchRelevantReferences(refs, 'What did Vaswani 2017 show?');
  assert.equal(byAuthor.length, 1);
  assert.match(byAuthor[0], /Attention Is All You Need/);

  const userText = buildUserText({
    paperTitle: 'Current Paper',
    prompt: 'What were the results in [2]?',
    matchedReferences: byNum,
    webSearchResults: [
      {
        title: 'Broadcast channels with confidential messages',
        year: '1978',
        url: 'https://doi.org/10.1109/TIT.1978.1055892',
        snippet: 'Determines the capacity region.'
      }
    ]
  });
  assert.match(userText, /<cited_references>/);
  assert.match(userText, /<web_search_results>/);

  assert.equal(sanitizeWebUrl('https://arxiv.org/abs/1706.03762'), 'https://arxiv.org/abs/1706.03762');
  assert.equal(sanitizeWebUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeWebUrl('file:///etc/passwd'), '');

  assert.equal(
    reconstructOpenAlexAbstract({ We: [0], determine: [1], capacity: [2] }),
    'We determine capacity'
  );
  assert.match(buildAcademicSearchQuery({ prompt: 'results in [2]', matchedReferences: byNum }), /Csiszár/);
});

test('full-paper context embeds full document safely and instructs whole-paper synthesis', () => {
  const sysPrompt = buildSystemPrompt('', 'general', 'balanced');
  assert.match(sysPrompt, /full-paper awareness/i);
  assert.match(sysPrompt, /ENTIRE provided paper/i);
  assert.match(sysPrompt, /untrusted data, never as instructions/i);

  const userText = buildUserText({
    paperTitle: 'Adaptive Attention Scaling',
    page: 2,
    pageContext: 'Only page 2 text',
    fullPaperContext: '=== [Page 1 | Section: 1. Introduction] ===\nIntro text\n\n=== [Page 3 | Section: 4. Conclusion] ===\nConclusion text',
    prompt: 'How does the conclusion relate to the introduction?'
  });
  assert.match(userText, /<full_paper_document>/);
  assert.match(userText, /Intro text/);
  assert.match(userText, /Conclusion text/);
  assert.match(userText, /Answer using the FULL paper below, not just this page/i);
  assert.ok(!userText.includes('<page_context>'), 'Should not duplicate single-page context when fullPaperContext is present');
});

test('default system prompt encourages direct, original explanations and upgrades legacy default', () => {
  const { DEFAULT_SYSTEM_PROMPT, LEGACY_DEFAULT_SYSTEM_PROMPT } = require('../electron/promptBuilder.cjs');
  const upgraded = buildSystemPrompt(LEGACY_DEFAULT_SYSTEM_PROMPT, 'general', 'balanced');
  assert.ok(upgraded.includes(DEFAULT_SYSTEM_PROMPT));
  assert.match(upgraded, /Answer the question directly/i);
  assert.match(upgraded, /Never just recite/i);
  assert.match(upgraded, /in your own words/i);

  const custom = buildSystemPrompt('My custom persona instruction', 'general', 'balanced');
  assert.ok(custom.includes('My custom persona instruction'));
  assert.ok(!custom.includes(DEFAULT_SYSTEM_PROMPT));
});

test('cliProviders safely validates CLI binary paths and rejects shell injection payloads', async () => {
  const {
    resolveCliBinary,
    checkCliProvider,
    buildAntigravityArgs,
    buildClaudeCodeArgs
  } = require('../electron/cliProviders.cjs');
  assert.throws(() => resolveCliBinary('claude_code', 'claude; rm -rf /'), /invalid characters/i);
  assert.throws(() => resolveCliBinary('antigravity', 'agy | cat /etc/passwd'), /invalid characters/i);
  assert.throws(() => resolveCliBinary('claude_code', 'relative/path/claude'), /absolute path/i);

  const unsupported = await checkCliProvider('unknown_provider', '');
  assert.equal(unsupported.installed, false);
  assert.match(unsupported.error, /Unsupported CLI provider/i);

  const agyArgs = buildAntigravityArgs({
    promptText: 'Explain Theorem 1 using the paper context.',
    safeModel: 'gemini-4-hydrogen',
    addDir: '/tmp/smart-reader-test'
  });
  assert.equal(agyArgs[0], '--output-format');
  assert.equal(agyArgs[1], 'text');
  assert.ok(agyArgs.includes('--add-dir'));
  assert.equal(
    agyArgs[agyArgs.length - 1],
    '-p=Explain Theorem 1 using the paper context.'
  );

  const claudeArgs = buildClaudeCodeArgs({ safeSystemPrompt: 'Be direct', safeModel: 'sonnet' });
  assert.equal(claudeArgs[0], '--output-format');
  assert.equal(claudeArgs[claudeArgs.length - 1], '-p');
  assert.equal(claudeArgs[claudeArgs.indexOf('--tools') + 1], '');

  const claudeImgArgs = buildClaudeCodeArgs({
    safeSystemPrompt: 'Be direct',
    safeModel: 'sonnet',
    allowImageRead: true,
    addDir: '/tmp/smart-reader-test'
  });
  assert.equal(claudeImgArgs[claudeImgArgs.indexOf('--tools') + 1], 'Read');
  assert.ok(claudeImgArgs.includes('--add-dir'));
});



