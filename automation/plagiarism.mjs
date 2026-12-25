// automation/plagiarism.mjs
// Deterministic all-pairs peer plagiarism detection for code and logic explanations.

const KEYWORDS = new Set([
    // C / C++ / Java / JS / Python shared & language keywords
    'if', 'else', 'elif', 'for', 'while', 'do', 'switch', 'case', 'default', 'break',
    'continue', 'return', 'try', 'catch', 'except', 'finally', 'throw', 'raise',
    'class', 'struct', 'enum', 'interface', 'extends', 'implements', 'new', 'this', 'self',
    'public', 'private', 'protected', 'static', 'final', 'const', 'let', 'var', 'void',
    'int', 'long', 'short', 'float', 'double', 'char', 'bool', 'boolean', 'string', 'auto',
    'unsigned', 'signed', 'true', 'false', 'null', 'nullptr', 'none', 'undefined',
    'def', 'lambda', 'pass', 'yield', 'import', 'from', 'as', 'with', 'in', 'not', 'and', 'or', 'is',
    'function', 'async', 'await', 'of', 'typeof', 'instanceof',
    'include', 'using', 'namespace', 'std', 'vector', 'map', 'unordered_map', 'set',
    'unordered_set', 'pair', 'queue', 'stack', 'deque', 'priority_queue', 'push_back',
    'sizeof', 'printf', 'scanf', 'cin', 'cout', 'endl', 'len', 'range', 'print', 'append',
    'system', 'out', 'println', 'scanner', 'arraylist', 'hashmap', 'hashset', 'math',
    'console', 'log', 'length', 'push', 'pop', 'sort', 'slice', 'split', 'join'
]);

const STOP_WORDS = new Set([
    'the', 'a', 'an', 'and', 'or', 'but', 'if', 'then', 'else', 'for', 'of', 'to', 'in',
    'on', 'at', 'by', 'with', 'from', 'as', 'is', 'are', 'was', 'were', 'be', 'been',
    'this', 'that', 'these', 'those', 'it', 'its', 'we', 'i', 'you', 'they', 'our', 'my',
    'will', 'would', 'can', 'could', 'should', 'have', 'has', 'had', 'do', 'does', 'did',
    'so', 'using', 'used', 'use', 'each', 'all', 'any', 'into', 'out', 'up', 'down'
]);

/**
 * Extract the logic explanation and QnA from the composite qna field stored by LiveQuiz.jsx.
 */
export function parseExplanationAndQna(rawQna = '') {
    if (typeof rawQna !== 'string') return { explanation: '', qna: '' };
    if (rawQna.includes('|||EXPL|||')) {
        const [explanation, ...rest] = rawQna.split('|||EXPL|||');
        return {
            explanation: (explanation || '').trim(),
            qna: rest.join('|||EXPL|||').trim()
        };
    }
    return { explanation: '', qna: rawQna.trim() };
}

/**
 * Strip comments and string/number literals, then tokenize code so variable renames
 * and formatting changes still match structurally.
 */
export function normalizeCodeTokens(code = '', language = '') {
    if (!code || typeof code !== 'string') return [];

    let cleaned = code.replace(/\r\n/g, '\n');

    // Remove Python triple-quoted strings/docstrings
    if (language.toLowerCase().includes('python')) {
        cleaned = cleaned.replace(/"""[\s\S]*?"""|'''[\s\S]*?'''/g, ' STR ');
        cleaned = cleaned.replace(/#[^\n]*/g, ' ');
    } else {
        // Remove C-style block and line comments, plus # comments except #include/#define
        cleaned = cleaned.replace(/\/\*[\s\S]*?\*\//g, ' ');
        cleaned = cleaned.replace(/\/\/[^\n]*/g, ' ');
    }

    // Replace string and char literals
    cleaned = cleaned.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, ' STR ');

    // Replace numeric literals
    cleaned = cleaned.replace(/\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?\b/g, ' NUM ');

    // Tokenize identifiers, multi-char operators, and single-char punctuation
    const rawTokens = cleaned.match(/[A-Za-z_][A-Za-z0-9_]*|==|!=|<=|>=|&&|\|\||\+\+|--|->|<<|>>|\+=|-=|\*=|\/=|[^\s]/g) || [];

    return rawTokens.map(tok => {
        if (tok === 'STR' || tok === 'NUM') return tok;
        if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(tok)) {
            const lower = tok.toLowerCase();
            return KEYWORDS.has(lower) ? lower : 'ID';
        }
        return tok;
    });
}

/**
 * Normalize English explanation text into meaningful lowercase word tokens.
 */
export function normalizeExplanationWords(text = '') {
    if (!text || typeof text !== 'string') return [];
    const words = text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(w => w.length > 1 && !STOP_WORDS.has(w));
    return words;
}

/**
 * Build multiset (frequency map) of k-gram shingles from a token array.
 */
function buildShingleCounts(tokens, k) {
    const counts = new Map();
    if (tokens.length < k) return counts;
    for (let i = 0; i <= tokens.length - k; i++) {
        const shingle = tokens.slice(i, i + k).join(' ');
        counts.set(shingle, (counts.get(shingle) || 0) + 1);
    }
    return counts;
}

/**
 * Weighted Jaccard similarity over k-gram multisets (0.0 to 1.0).
 */
export function computeShingleSimilarity(tokensA, tokensB, k = 5) {
    if (tokensA.length < k || tokensB.length < k) return 0;

    const mapA = buildShingleCounts(tokensA, k);
    const mapB = buildShingleCounts(tokensB, k);

    let intersection = 0;
    let union = 0;

    const allKeys = new Set([...mapA.keys(), ...mapB.keys()]);
    for (const key of allKeys) {
        const a = mapA.get(key) || 0;
        const b = mapB.get(key) || 0;
        intersection += Math.min(a, b);
        union += Math.max(a, b);
    }

    return union === 0 ? 0 : intersection / union;
}

/**
 * Run all-pairs peer plagiarism detection across every submission for a closed week.
 *
 * @param {Array<Object>} submissions - Array of Firestore submission objects
 * @param {Object} [thresholds] - Optional threshold overrides
 * @returns {Map<string, Object>} Map keyed by student_email
 */
export function detectWeekPeerPlagiarism(submissions, thresholds = {}) {
    const {
        codeThreshold = 0.85,
        explanationThreshold = 0.75,
        minFinalCodeTokens = 35,
        minOtherCodeTokens = 25,
        minExplanationWords = 20
    } = thresholds;

    // Pre-compute normalized tokens once per submission
    const prepared = submissions.map(sub => {
        const sols = Array.isArray(sub.solutions) ? sub.solutions : [];
        const codeTokensByIndex = sols.map(s => normalizeCodeTokens(s?.code || '', s?.language || ''));
        const finalIndex = sols.length - 1;
        const { explanation } = parseExplanationAndQna(sols[finalIndex]?.qna || '');

        return {
            email: sub.student_email,
            name: sub.student_name || sub.student_email,
            solutions: sols,
            codeTokensByIndex,
            explanationWords: normalizeExplanationWords(explanation)
        };
    });

    const results = new Map();
    for (const item of prepared) {
        results.set(item.email, {
            peerPlagiarismDetected: false,
            maxSimilarity: 0,
            matches: []
        });
    }

    for (let i = 0; i < prepared.length; i++) {
        for (let j = i + 1; j < prepared.length; j++) {
            const a = prepared[i];
            const b = prepared[j];
            if (!a.email || !b.email || a.email === b.email) continue;

            const maxQuestions = Math.max(a.codeTokensByIndex.length, b.codeTokensByIndex.length);
            const finalIndex = maxQuestions - 1;
            const highCodeMatches = [];

            for (let qIdx = 0; qIdx < maxQuestions; qIdx++) {
                const tokA = a.codeTokensByIndex[qIdx] || [];
                const tokB = b.codeTokensByIndex[qIdx] || [];
                const minRequired = qIdx === finalIndex ? minFinalCodeTokens : minOtherCodeTokens;

                if (tokA.length < minRequired || tokB.length < minRequired) continue;

                const sim = computeShingleSimilarity(tokA, tokB, 5);

                if (sim >= codeThreshold) {
                    highCodeMatches.push({
                        questionIndex: qIdx,
                        questionTitle: a.solutions[qIdx]?.title || `Question ${qIdx + 1}`,
                        type: 'code',
                        similarity: Number(sim.toFixed(3))
                    });
                }
            }

            // Check explanation text similarity
            let explMatch = null;
            if (a.explanationWords.length >= minExplanationWords && b.explanationWords.length >= minExplanationWords) {
                const explSim = computeShingleSimilarity(a.explanationWords, b.explanationWords, 4);
                if (explSim >= explanationThreshold) {
                    explMatch = {
                        questionIndex: finalIndex,
                        questionTitle: a.solutions[finalIndex]?.title || `Question ${finalIndex + 1}`,
                        type: 'explanation',
                        similarity: Number(explSim.toFixed(3))
                    };
                }
            }

            // Flag pair if: final question's code copied, OR its explanation copied, OR >= 2 questions copied
            const hasFinalCodeMatch = highCodeMatches.some(m => m.questionIndex === finalIndex);
            const isPeerPlagiarized = hasFinalCodeMatch || Boolean(explMatch) || highCodeMatches.length >= 2;

            if (isPeerPlagiarized) {
                const pairEvidence = [...highCodeMatches, ...(explMatch ? [explMatch] : [])];
                const pairMaxSim = Math.max(...pairEvidence.map(m => m.similarity));

                const recordFor = (ownerEmail, matchedEmail) => {
                    const entry = results.get(ownerEmail);
                    entry.peerPlagiarismDetected = true;
                    entry.maxSimilarity = Math.max(entry.maxSimilarity, pairMaxSim);
                    for (const ev of pairEvidence) {
                        entry.matches.push({
                            matchedEmail,
                            ...ev
                        });
                    }
                };

                recordFor(a.email, b.email);
                recordFor(b.email, a.email);
            }
        }
    }

    return results;
}
