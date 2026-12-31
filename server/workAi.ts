import { GoogleGenAI } from '@google/genai';

const MODEL = 'gemini-helium';

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured. Add it in Settings → Secrets to enable AI-powered organization.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export interface CompactWorkRecord {
  id: string;
  code: string;
  type: string;
  status: string;
  priority: string;
  title: string;
  summary: string;
  category: string;
  tags: string[];
  projectId: string;
  startedAt: string;
  dueDate: string;
  completedAt: string;
}

export interface CategorizeResult {
  suggestedType: string;
  suggestedCategory: string;
  suggestedPriority: string;
  suggestedTags: string[];
  suggestedSummary: string;
  rationale: string;
}

export async function aiCategorizeWork(input: {
  title: string;
  body: string;
  currentType?: string;
}): Promise<CategorizeResult> {
  const ai = getClient();
  const prompt = [
    'Analyze this work archive entry and suggest the best classification, category, priority, concise tags, and a 1-2 sentence summary.',
    `Allowed types: project, subproject, task, subtask, activity, note, instruction, decision, meeting, documentation, document, report, issue, followup, deadline, communication.`,
    `Allowed priorities: low, medium, high, critical.`,
    `Preferred categories: Operations, Safety & Compliance, DOT Audit, ELD & Telematics, Driver Management, Maintenance, Documentation, Administration, Technical / IT, General.`,
    `Current type: ${input.currentType || 'note'}`,
    `Title: ${input.title.slice(0, 240)}`,
    `Content:\n${input.body.slice(0, 6000)}`,
  ].join('\n\n');

  const interaction = await ai.interactions.create({
    model: MODEL,
    input: prompt,
    store: false,
    system_instruction:
      'You are an executive fleet operations archivist. Return strictly valid JSON matching the schema. Never invent facts outside the input.',
    generation_config: { thinking_level: 'low' },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          suggestedType: { type: 'string' },
          suggestedCategory: { type: 'string' },
          suggestedPriority: { type: 'string' },
          suggestedTags: { type: 'array', items: { type: 'string' } },
          suggestedSummary: { type: 'string' },
          rationale: { type: 'string' },
        },
        required: [
          'suggestedType',
          'suggestedCategory',
          'suggestedPriority',
          'suggestedTags',
          'suggestedSummary',
          'rationale',
        ],
      },
    },
  });

  const raw = interaction.output_text?.trim();
  if (!raw) throw new Error('AI returned an empty categorization response.');
  return JSON.parse(raw) as CategorizeResult;
}

export interface RelatedResult {
  duplicates: Array<{ id: string; code: string; title: string; reason: string; confidence: string }>;
  related: Array<{ id: string; code: string; title: string; reason: string }>;
}

export async function aiFindRelatedAndDuplicates(input: {
  target: { id?: string; title: string; body: string; type: string; category: string };
  candidates: CompactWorkRecord[];
}): Promise<RelatedResult> {
  const ai = getClient();
  const compactList = input.candidates
    .filter((c) => c.id !== input.target.id)
    .slice(0, 80)
    .map((c) => ({
      id: c.id,
      code: c.code,
      type: c.type,
      title: c.title.slice(0, 120),
      category: c.category,
      summary: c.summary.slice(0, 160),
      tags: c.tags.slice(0, 5),
    }));

  if (compactList.length === 0) {
    return { duplicates: [], related: [] };
  }

  const prompt = [
    'Compare the target record against the existing archive records.',
    'Identify (1) likely DUPLICATE records covering the exact same work/issue, and (2) RELATED records worth cross-linking (e.g., matching project, driver, system, decision, follow-up, or root cause).',
    'Only cite IDs from the provided list.',
    `Target:\n${JSON.stringify({
      type: input.target.type,
      category: input.target.category,
      title: input.target.title.slice(0, 240),
      body: input.target.body.slice(0, 2500),
    })}`,
    `Existing records:\n${JSON.stringify(compactList)}`,
  ].join('\n\n');

  const interaction = await ai.interactions.create({
    model: MODEL,
    input: prompt,
    store: false,
    system_instruction:
      'Be conservative with duplicates (high similarity only). Be practical with related links. Return only IDs present in the candidate list.',
    generation_config: { thinking_level: 'low' },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          duplicates: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                code: { type: 'string' },
                title: { type: 'string' },
                reason: { type: 'string' },
                confidence: { type: 'string' },
              },
              required: ['id', 'code', 'title', 'reason', 'confidence'],
            },
          },
          related: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                code: { type: 'string' },
                title: { type: 'string' },
                reason: { type: 'string' },
              },
              required: ['id', 'code', 'title', 'reason'],
            },
          },
        },
        required: ['duplicates', 'related'],
      },
    },
  });

  const raw = interaction.output_text?.trim();
  if (!raw) throw new Error('AI returned an empty similarity response.');
  const parsed = JSON.parse(raw) as RelatedResult;
  const allowedIds = new Set(compactList.map((c) => c.id));
  return {
    duplicates: (parsed.duplicates || []).filter((d) => allowedIds.has(d.id)),
    related: (parsed.related || []).filter((r) => allowedIds.has(r.id)),
  };
}

export interface NaturalLanguageSearchResult {
  matchedIds: string[];
  interpretation: string;
}

export async function aiNaturalLanguageSearch(input: {
  query: string;
  records: CompactWorkRecord[];
}): Promise<NaturalLanguageSearchResult> {
  const ai = getClient();
  const compactList = input.records.slice(0, 120).map((c) => ({
    id: c.id,
    code: c.code,
    type: c.type,
    status: c.status,
    priority: c.priority,
    title: c.title.slice(0, 120),
    summary: c.summary.slice(0, 160),
    category: c.category,
    tags: c.tags.slice(0, 6),
    startedAt: c.startedAt,
    dueDate: c.dueDate,
    completedAt: c.completedAt,
  }));

  if (compactList.length === 0) {
    return { matchedIds: [], interpretation: 'Your work archive has no records yet.' };
  }

  const prompt = [
    `User natural-language search query: "${input.query.slice(0, 400)}"`,
    `Today's date: ${new Date().toISOString().slice(0, 10)}`,
    'Return the IDs of all matching records ranked best-first, plus a one-sentence interpretation of what you searched for.',
    `Archive records:\n${JSON.stringify(compactList)}`,
  ].join('\n\n');

  const interaction = await ai.interactions.create({
    model: MODEL,
    input: prompt,
    store: false,
    system_instruction:
      'Match by topic, intent, status, record type, dates, tags, and code. Only return IDs present in the provided list.',
    generation_config: { thinking_level: 'low' },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          matchedIds: { type: 'array', items: { type: 'string' } },
          interpretation: { type: 'string' },
        },
        required: ['matchedIds', 'interpretation'],
      },
    },
  });

  const raw = interaction.output_text?.trim();
  if (!raw) throw new Error('AI search returned an empty response.');
  const parsed = JSON.parse(raw) as NaturalLanguageSearchResult;
  const allowedIds = new Set(compactList.map((c) => c.id));
  return {
    matchedIds: (parsed.matchedIds || []).filter((id) => allowedIds.has(id)),
    interpretation: parsed.interpretation || '',
  };
}

export async function aiSummarizeWork(input: {
  scope: 'daily' | 'weekly' | 'project' | 'record';
  label: string;
  records: CompactWorkRecord[];
  extraContext?: string;
}): Promise<{ summary: string }> {
  const ai = getClient();
  const digest = input.records.slice(0, 100).map((r) => ({
    code: r.code,
    type: r.type,
    status: r.status,
    priority: r.priority,
    title: r.title,
    summary: r.summary,
    category: r.category,
    startedAt: r.startedAt,
    dueDate: r.dueDate,
    completedAt: r.completedAt,
  }));

  const prompt = [
    `Generate a clear, executive ${input.scope} work summary for: ${input.label}.`,
    'Structure it with short headings: Overview, Completed Work, In Progress / Pending, Key Decisions or Issues, and Recommended Next Steps.',
    'Do not fabricate any work items or dates not present below.',
    input.extraContext ? `Additional details:\n${input.extraContext.slice(0, 8000)}` : '',
    `Records (${digest.length}):\n${JSON.stringify(digest)}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const interaction = await ai.interactions.create({
    model: MODEL,
    input: prompt,
    store: false,
    system_instruction:
      'Write concise, plain-English operational summaries suitable for permanent archive records. Never claim to have modified or deleted any record.',
    generation_config: { thinking_level: 'low' },
  });

  const text = interaction.output_text?.trim();
  if (!text) throw new Error('AI returned an empty summary.');
  return { summary: text };
}
