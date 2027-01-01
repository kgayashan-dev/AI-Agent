import { ChatMessage, ConversationIntent, ProjectSpecification, TaskType } from '../types.js';

export interface IntentContext {
  /** The conversation already owns a project on disk. */
  hasActiveProject?: boolean;
  /** Requirements are being gathered and nothing has been built yet. */
  gatheringRequirements?: boolean;
  /** The user was shown what NEXORA read from a picture and is asked whether it is right. */
  confirmingDesign?: boolean;
  /** The active project's last task did not complete. */
  hasUnfinishedTask?: boolean;
  /** The user opened a real folder that is not NEXORA's own source tree. */
  hasOpenRepository?: boolean;
  /** @deprecated kept for callers that only know whether a specification exists. */
  hasProjectSpec?: boolean;
}

export interface IntentDecision {
  intent: ConversationIntent;
  /** 'low' means the rules could not tell; a model may break the tie within safe bounds. */
  confidence: 'high' | 'low';
  reason: string;
}

const PROJECT_NOUN =
  '(?:web\\s*-?\\s*sites?|web\\s*-?\\s*apps?|web\\s*-?\\s*pages?|web\\s+applications?|landing\\s+pages?|online\\s+(?:store|shop)|e-?commerce(?:\\s+(?:site|store|shop|app))?|storefront|portfolio(?:\\s+site)?|dashboard|apps?|applications?|games?|calculators?|to-?do(?:\\s+(?:list|app))?|project|system|api|backend|service|cli|library|program|script|utility|tool|component|module|class|function|stored\\s+procedures?)';
const CREATE_VERB = '(?:create|build|develop|make|generate|implement|design|code|write|program|scaffold|set\\s*up)';

/** "create a responsive clothing website", but not "make the website header bigger". */
const NEW_PROJECT = new RegExp(
  `\\b${CREATE_VERB}\\b\\s+(?:me\\s+|us\\s+)?(?:(?:a|an|another|one|new|my|our|some|the\\s+following)\\s+)?(?:[\\w'&+#./-]+[\\s,]+){0,8}?${PROJECT_NOUN}\\b`,
  'i',
);
const NEW_PROJECT_ARTICLE = new RegExp(
  `\\b${CREATE_VERB}\\b\\s+(?:me\\s+|us\\s+)?(?:a|an|another|new)\\s+(?:[\\w'&+#./-]+[\\s,]+){0,8}?(?:web\\s*-?\\s*site|web\\s*-?\\s*app|web\\s+application|online\\s+(?:store|shop)|e-?commerce\\s+(?:site|store|shop|app)|app|application|game|project|system|api)\\b`,
  'i',
);
/** Sinhala: "... වෙබ් අඩවියක් හදන්න" (make a website). */
const NEW_PROJECT_SINHALA = /(?:වෙබ්|යෙදුම|ඇප්).*(?:හදන්න|හදලා|හදා|සාදන්න|සාදා|නිර්මාණය)/;
const EXPLICIT_RESTART = /\b(new\s+project|separate\s+project|start\s+over|from\s+scratch|brand[\s-]new|another\s+(?:web\s*site|site|app|project|one))\b/i;

const FILE_NAME = /\b[\w./-]+\.(?:html?|css|jsx?|tsx?|mjs|py|cs|sql|json|md|svg|razor|aspx|java|go|rs|php|sh|ya?ml|txt|csv|xml|toml|ini|rb|kt|swift|cpp|ps1|bat)\b/i;
const CHANGE_VERB =
  /\b(add|include|insert|put|change|update|modify|edit|remove|delete|drop|replace|rename|move|improve|enhance|redesign|restyle|refactor|resize|extend|adjust|make|use|set|switch|convert|increase|decrease|show|hide|align|cent(?:er|re)|animate|implement|create|build|write|develop|generate|give|provide|finish|complete|fix|repair|correct)\b/i;
const IMPERATIVE_START =
  /^(?:(?:please|now|then|and|also|ok(?:ay)?|next|so|can\s+you|could\s+you|would\s+you|will\s+you|i\s+(?:want|need|would\s+like)(?:\s+you)?(?:\s+to)?|i'd\s+like(?:\s+you)?(?:\s+to)?|let'?s|you\s+should)[\s,]+)*(?:please\s+)?(?:add|include|insert|put|change|update|modify|edit|remove|delete|drop|replace|rename|move|improve|enhance|redesign|restyle|refactor|resize|extend|adjust|make|use|set|switch|convert|increase|decrease|show|hide|align|cent(?:er|re)|animate|implement|create|build|write|develop|generate|give|provide|finish|complete|fix|repair|correct|debug)\b/i;
const UI_NOUN =
  /\b(pages?|section|header|footer|nav(?:igation|bar)?|menu|button|form|image|images|hero|logo|colou?rs?|theme|font|layout|cart|checkout|filter|products?|title|heading|text|link|style|stylesheet|css|html|javascript|script|site|website|app|project|responsive|mobile|dark\s+mode|animation|gallery|slider|carousel|modal|table|card|cards|banner|icon|icons|contact|about|services|pricing|testimonials?|faq|code|file|files|function|feature)\b/i;

const QUESTION_START =
  /^(?:what|who|whom|whose|why|when|where|which|how|is|are|was|were|does|do|did|has|have|should|tell\s+me|explain|define|describe|compare|list|summari[sz]e)\b/i;
const TECH_TOPIC =
  /\b(node\.?js|typescript|javascript|python|java|c#|\.net|asp\.net|react|next\.js|vue|angular|sql|database|api|rest|docker|kubernetes|git|ai\s+models?|llms?|architecture|algorithms?|html|css|http|dapper|entity\s+framework|stored\s+procedures?|transaction|index(?:es|ing)?|oauth|jwt)\b/i;

const GREETING =
  /^(?:hi+|hello+|hey+|yo|howdy|greetings|good\s+(?:morning|afternoon|evening|night|day)|ayubowan|ආයුබෝවන්|හෙලෝ|හායි|வணக்கம்)(?:\s+(?:there|all|everyone|nexora|friend))?[\s!?.,]*(?:how\s+are\s+you(?:\s+(?:today|doing))?)?[\s!?.]*$/i;
const PLEASANTRY =
  /^(?:thanks?(?:\s+(?:you|a\s+lot|so\s+much))?|thank\s+you(?:\s+(?:very|so)\s+much)?|cheers|great|nice|cool|awesome|perfect|excellent|wow|good(?:\s+job)?|well\s+done|looks?\s+(?:good|great|nice)|ok(?:ay)?|k|yes|no|yep|nope|sure|bye|goodbye|ස්තූතියි)(?:[\s,]+(?:thanks?|thank\s+you|it\s+looks?\s+\w+|that\s+looks?\s+\w+|nexora))?[\s!?.]*$/i;
const AFFIRM_START =
  /^(?:yes|yep|yeah|sure|ok(?:ay)?|please\s+do|go\s+ahead|proceed|start|begin|do\s+it|build\s+it|create\s+it|develop\s+it|you\s+(?:decide|choose)|use\s+(?:your\s+)?(?:defaults?|best\s+judge?ment)|up\s+to\s+you|anything\s+is\s+fine|that'?s\s+(?:all|it))\b/i;
const CONTINUE =
  /^(?:(?:please|ok(?:ay)?|yes)[\s,]+)*(?:continue|resume|carry\s+on|keep\s+going|go\s+on|try\s+again|retry|finish\s+(?:it|the\s+(?:rest|project|website|site|work|task))|complete\s+(?:it|the\s+(?:rest|project|website|site|work|task)))\b/i;

const CREATIVE_NOUN = /\b(lyrics|songs?|poems?|poetry|haiku|limerick|(?:short\s+)?stor(?:y|ies)|essays?|verse|chorus|jokes?|novel|speech|riddles?)\b/i;
const CREATIVE_VERB = /\b(write|compose|create|tell|make|give|generate|draft)\b/i;
const CREATIVE_SI = /(ගීත|කවි|කතාව|සිංදු|පද\s*රචනා)/;
const TRANSLATE = /\b(translate|translation)\b/i;
const TRANSLATE_SI = /(පරිවර්තනය|භාෂාන්තර)/;

const REVIEW = /\b(?:code\s+review|security\s+(?:review|audit)|(?:review|audit)\s+(?:the|this|my|our|current|all|these)?\s*(?:[\w-]+\s+){0,3}(?:code|codebase|repo(?:sitory)?|project|file|files|changes|diff|pull\s+request|procedure|module|function|class))\b/i;
const DEBUG = /\b(debug|stack\s*trace|exception|traceback|(?:is|are|not|isn'?t|doesn'?t|don'?t|does\s+not|do\s+not|stopped)\s+work(?:ing|s)?|broken|crash(?:es|ing|ed)?|(?:fix|solve|resolve|repair)\b.{0,60}\b(?:bugs?|errors?|issues?|problems?|tests?|crash)|failing\s+tests?|throws?\s+an?\s+error)\b/i;
const EXPORT = /\b(zip|archive|export|package|download(?:able)?)\b/i;

/** Would a message like "business, maroon and white, home/about/contact pages" describe a project? */
const REQUIREMENT_SIGNAL =
  /\b(colou?rs?|theme|pages?|website|site|brand|business|company|shop|store|design|layout|modern|minimal(?:ist)?|elegant|professional|responsive|interactive|forms?|cart|gallery|home|about|services|contact|products?|logo|zip|features?|dark|light|bootstrap|tailwind|react|html|css|javascript)\b/i;
const COLOR_WORD =
  /\b(maroon|navy|gold|golden|emerald|teal|turquoise|blue|red|green|black|white|gr[ae]y|silver|purple|violet|pink|orange|yellow|brown|beige|cream|crimson|burgundy|indigo|cyan|magenta|lime|olive|coral|ivory)\b/i;

/** Purely conversational: never touches the active specification or project. */
export const CONVERSATIONAL_INTENTS: ReadonlySet<ConversationIntent> = new Set([
  'greeting',
  'general_question',
  'technical_explanation',
  'creative_writing',
  'translation',
]);

export function isEngineeringIntent(intent: ConversationIntent): boolean {
  return !CONVERSATIONAL_INTENTS.has(intent) && intent !== 'requirement_clarification';
}

export function wantsNewProject(prompt: string): boolean {
  return EXPLICIT_RESTART.test(prompt) || NEW_PROJECT_ARTICLE.test(prompt);
}

/** "Can you develop a website?" names a deliverable but nothing about it. */
export function isBareRequest(prompt: string): boolean {
  const rest = prompt
    .toLowerCase()
    .replace(/\b(can|could|would|will|you|please|hi|hello|hey|i|we|want|need|would|like|to|me|us|for|the|a|an|my|our|new|simple|small|nice|good|develop|build|create|make|design|generate|help|with|web\s*-?\s*site|web\s*-?\s*app|website|webpage|web\s+page|site|app|application|one|do|have)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '');
  return rest.length === 0;
}

/** Keyboard noise such as "sssss" must never be taken for an instruction. */
function isUnclear(text: string): boolean {
  if (/\s/.test(text) || /[^\x00-\x7F]/.test(text) || text.length < 3) return false;
  return /(.)\1{3,}/i.test(text) || !/[aeiouy]/i.test(text) || !/[a-z]/i.test(text);
}

export function isGoAhead(prompt: string): boolean {
  return AFFIRM_START.test(prompt.trim());
}

/** Rules first: they are instant, reproducible, and cover the cases that must never go wrong. */
export function decideIntent(prompt: string, ctx: IntentContext = {}): IntentDecision {
  const text = prompt.trim();
  const high = (intent: ConversationIntent, reason: string): IntentDecision => ({ intent, confidence: 'high', reason });
  const low = (intent: ConversationIntent, reason: string): IntentDecision => ({ intent, confidence: 'low', reason });
  if (!text) return high('general_question', 'empty message');

  if (GREETING.test(text)) return high('greeting', 'greeting');
  if (isUnclear(text) && !FILE_NAME.test(text)) return high('general_question', 'unclear text');

  // While requirements are being gathered "yes" / "go ahead" is an answer, not small talk.
  if (ctx.gatheringRequirements && AFFIRM_START.test(text)) {
    return high('requirement_clarification', 'approval to start with the gathered requirements');
  }
  // "Looks good" is the answer to "is this right?".
  if (ctx.confirmingDesign && ((PLEASANTRY.test(text) && !/thank|cheers|bye|^no/i.test(text)) || /^(?:it|that|this|all|everything|looks?|sounds?)\b.{0,20}\b(?:good|great|perfect|right|correct|fine)\b[^?]*$/i.test(text))) {
    return high('requirement_clarification', 'approves the design that was read');
  }
  if (PLEASANTRY.test(text)) return high('greeting', 'pleasantry');

  const mentionsProject = new RegExp(`\\b${PROJECT_NOUN}\\b`, 'i').test(text);
  const createsProject = NEW_PROJECT.test(text) || NEW_PROJECT_SINHALA.test(text);

  if ((TRANSLATE.test(text) && !createsProject) || TRANSLATE_SI.test(text)) return high('translation', 'translation request');
  if (
    (CREATIVE_SI.test(text) || (CREATIVE_NOUN.test(text) && CREATIVE_VERB.test(text))) &&
    !/\b(web\s*-?\s*site|web\s*-?\s*app|app|application|page|html|css|javascript|code|script|section|project)\b/i.test(text)
  ) {
    return high('creative_writing', 'creative writing request');
  }

  if (CONTINUE.test(text)) {
    if (ctx.hasUnfinishedTask || ctx.hasActiveProject) return high('task_continuation', 'asked to continue the active task');
    if (ctx.gatheringRequirements) return high('requirement_clarification', 'asked to proceed with the gathered requirements');
    return high('general_question', 'nothing to continue');
  }

  const isQuestion = QUESTION_START.test(text) || (/\?\s*$/.test(text) && !IMPERATIVE_START.test(text));
  if (REVIEW.test(text) && !createsProject) return high('code_review', 'review request');
  if (DEBUG.test(text) && !createsProject) {
    if (ctx.hasActiveProject || ctx.hasOpenRepository || FILE_NAME.test(text)) return high('debugging', 'defect report on existing code');
    return high('technical_explanation', 'defect question with no project open');
  }
  if (isQuestion) {
    return high(TECH_TOPIC.test(text) ? 'technical_explanation' : 'general_question', 'question');
  }

  if (createsProject && (!ctx.hasActiveProject || wantsNewProject(text)) && !(ctx.gatheringRequirements && !EXPLICIT_RESTART.test(text))) {
    return isBareRequest(text)
      ? high('requirement_clarification', 'asks for a project without saying anything about it')
      : high('new_project_creation', 'asks for a new project');
  }

  if (ctx.gatheringRequirements) {
    if (createsProject || REQUIREMENT_SIGNAL.test(text) || COLOR_WORD.test(text) || IMPERATIVE_START.test(text)) {
      return high('requirement_clarification', 'adds requirements to the draft specification');
    }
    if (ctx.confirmingDesign) return high('requirement_clarification', 'corrects the design that was read');
    return low('requirement_clarification', 'may answer the questions that were asked');
  }

  if (ctx.hasActiveProject) {
    const changes = IMPERATIVE_START.test(text) || (CHANGE_VERB.test(text) && UI_NOUN.test(text));
    if (EXPORT.test(text) && !/\b(add|include|change|update|modify|remove|replace|improve|fix)\b/i.test(text)) {
      return high('artifact_export', 'asks for the project archive');
    }
    if (changes) return high('existing_project_modification', 'asks for a change to the active project');
    if (UI_NOUN.test(text) || COLOR_WORD.test(text) || FILE_NAME.test(text)) {
      return low('existing_project_modification', 'mentions parts of the active project');
    }
    return low('general_question', 'no engineering request recognised');
  }

  if (ctx.hasOpenRepository && /\b(zip|archive)\b/i.test(text) && !createsProject) return high('artifact_export', 'asks for an archive of the open folder');
  if (ctx.hasOpenRepository && (IMPERATIVE_START.test(text) || FILE_NAME.test(text))) {
    return high('existing_project_modification', 'asks for a change to the open repository');
  }
  if (IMPERATIVE_START.test(text) && FILE_NAME.test(text)) return high('new_project_creation', 'names files to create');
  if (mentionsProject && REQUIREMENT_SIGNAL.test(text) && /[,:]|\b(with|for|including)\b/i.test(text)) {
    return high('new_project_creation', 'describes a project');
  }
  if (IMPERATIVE_START.test(text) && UI_NOUN.test(text)) return low('new_project_creation', 'may describe a project');
  return low('general_question', 'no engineering request recognised');
}

/** Back-compatible helper returning only the label. */
export function classifyIntent(prompt: string, ctx: IntentContext = {}): ConversationIntent {
  return decideIntent(prompt, ctx).intent;
}

/** Labels a model may choose when the rules were unsure. It can never invent a new project. */
export function allowedModelIntents(ctx: IntentContext): ConversationIntent[] {
  const base: ConversationIntent[] = ['general_question', 'technical_explanation', 'creative_writing', 'translation'];
  if (ctx.gatheringRequirements) return [...base, 'requirement_clarification'];
  if (ctx.hasActiveProject) return [...base, 'existing_project_modification', 'task_continuation'];
  return [...base, 'requirement_clarification'];
}

const INTENT_MEANING: Partial<Record<ConversationIntent, string>> = {
  general_question: 'conversation, opinion, unclear text, or a question about anything other than code',
  technical_explanation: 'a question about programming or technology that needs only an explanation',
  creative_writing: 'asks for a poem, song, story or similar text',
  translation: 'asks to translate text',
  requirement_clarification: 'describes or answers questions about software the user wants built',
  existing_project_modification: 'asks to change the project that already exists',
  task_continuation: 'asks to keep going with the unfinished task',
};

export function buildIntentPrompt(prompt: string, ctx: IntentContext, history: ChatMessage[], spec?: ProjectSpecification): string {
  const recent = history
    .filter((m) => m.role === 'user' || (m.role === 'assistant' && m.content.trim()))
    .slice(-4)
    .map((m) => `${m.role}: ${m.content.replace(/\s+/g, ' ').slice(0, 240)}`)
    .join('\n');
  return [
    'Classify the latest user message. Reply with JSON only: {"intent":"<label>"}',
    `Labels:\n${allowedModelIntents(ctx).map((i) => `- ${i}: ${INTENT_MEANING[i]}`).join('\n')}`,
    ctx.gatheringRequirements && spec ? `The assistant is collecting requirements for: ${spec.objective}` : '',
    ctx.hasActiveProject && spec ? `Existing project: ${spec.objective}` : '',
    recent ? `Conversation:\n${recent}` : '',
    `Latest user message: ${JSON.stringify(prompt.slice(0, 600))}`,
    'If the message is gibberish or unclear, use general_question.',
  ].filter(Boolean).join('\n\n');
}

/** Two words are too little evidence for a model to decide that a project should change. */
export function worthAskingModel(prompt: string, decision: IntentDecision): boolean {
  return decision.confidence === 'low' && (/[^\x00-\x7F]/.test(prompt) || prompt.trim().split(/\s+/).length >= 3);
}

/** Accepts a model's answer only if it is one of the labels that are safe in this context. */
export function parseModelIntent(raw: string, ctx: IntentContext): ConversationIntent | null {
  const m = raw.match(/"intent"\s*:\s*"([a-z_]+)"/i);
  const label = m?.[1]?.toLowerCase() as ConversationIntent | undefined;
  return label && allowedModelIntents(ctx).includes(label) ? label : null;
}

export function taskTypeForIntent(prompt: string, intent: ConversationIntent, language: string): TaskType {
  if (intent === 'translation') return 'translation';
  if (intent === 'creative_writing') return 'creative_writing';
  if (isEngineeringIntent(intent)) return 'coding';
  if (/\b(solve|equation|integral|derivative|theorem|proof|probability|calculus|math(?:s|ematics)?)\b/i.test(prompt) || /(ගණිත)/.test(prompt)) {
    return 'math_reasoning';
  }
  if (language !== 'english') return 'multilingual';
  if (intent === 'technical_explanation' && /\b(code|typescript|javascript|python|c#|asp\.net|sql|react|next\.js|api|node\.?js)\b/i.test(prompt)) {
    return 'coding';
  }
  return 'general_chat';
}
