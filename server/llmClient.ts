import { GenerateContentParameters, GenerateContentResponse, Type } from '@google/genai';
import { getGeminiClient, withRetry } from './geminiClient.ts';
import { QueryComplexity, SearchResult, SourceDocument } from './types.ts';

export const LLM_MODEL = 'gemini-4-hydrogen';
export const PLANNER_MODEL = 'gemini-3.5-flash-lite';

export interface QueryAnalysisResult {
  complexity: QueryComplexity;
  inDomain: boolean;
  subQueries: string[];
  keywords: string[];
  reasoning: string;
}

/**
 * Step 6 & Module 4 Enhanced LLM Client
 * Wraps Gemini models (`gemini-4-hydrogen` + `gemini-3.5-flash-lite`) for:
 * - Direct request-response Q&A
 * - Grounded RAG generation with citation enforcement
 * - Fast complexity-aware Query Decomposition & Domain Relevance Classification
 * - Synthetic runbook generation
 */
export class LlmClient {
  public readonly model = LLM_MODEL;
  public readonly plannerModel = PLANNER_MODEL;

  private async generateWithFallback(
    params: Omit<GenerateContentParameters, 'model'>
  ): Promise<GenerateContentResponse> {
    const ai = getGeminiClient();
    try {
      return await withRetry(() =>
        ai.models.generateContent({
          ...params,
          model: this.model,
        })
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('PerDay') || msg.includes('429') || msg.includes('503')) {
        return await withRetry(() =>
          ai.models.generateContent({
            ...params,
            model: this.plannerModel,
          })
        );
      }
      throw err;
    }
  }

  async askDirect(userQuery: string): Promise<string> {
    const response = await this.generateWithFallback({
      contents: userQuery,
      config: {
        systemInstruction:
          'You are a general Site Reliability Engineering assistant answering without access to internal company runbooks. Answer concisely based only on general industry knowledge, and explicitly state if internal error codes, private Slack channels, or internal cluster identifiers are unknown to you.',
      },
    });
    return (response.text ?? '').trim();
  }

  async analyzeAndDecomposeQuery(
    userQuery: string,
    availableServices: string[]
  ): Promise<QueryAnalysisResult> {
    const ai = getGeminiClient();
    const serviceList = availableServices.join(', ');

    const response: GenerateContentResponse = await withRetry(() =>
      ai.models.generateContent({
        model: this.plannerModel,
        contents: [
          `Available Atlas internal services & runbook domains: ${serviceList}, incident severity SLAs, Alertmanager, PostgreSQL zero-downtime migrations, billing webhooks/idempotency, JWT/JWKS auth.`,
          `User Query: "${userQuery}"`,
        ].join('\n'),
        config: {
          systemInstruction: [
            'You are a query planner for an internal CloudOps/SRE RAG system (Atlas Cloud Platform).',
            'Analyze the user query and classify its complexity:',
            '- single_fact: asks about ONE service or ONE runbook (even if asking for 2–3 attributes like error code + threshold + script of the same service).',
            '- symptom_paraphrase: describes an outage symptom without naming internal codes or services.',
            '- discontiguous_multi_fact: asks about TWO or THREE distinct services/runbooks that live in separate documents (e.g. a service mitigation plus an organisation-wide policy, or the same symptom on two different services).',
            '- out_of_domain: asks about third-party products, platforms or corporate policies that are clearly absent from Atlas internal runbooks (e.g. unrelated SaaS tools, HR or finance policy).',
            'Set inDomain=false ONLY if the query is clearly about unrelated external software or corporate policy not covered by Atlas SRE runbooks.',
            'DECOMPOSITION RULE: Emit ONE subQuery per distinct service/runbook domain. If a query asks several questions about the SAME service plus one question about a cross-cutting policy, merge the same-service questions into ONE subQuery and put the policy question in a second subQuery (2 subQueries total, not 3). For single_fact or symptom_paraphrase, emit 1 focused/expanded subQuery.',
            'Extract 3 to 6 concise technical keywords/identifiers (e.g., error codes, CLI tools, acronyms, service names) to help BM25 lexical retrieval.',
          ].join(' '),
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              complexity: {
                type: Type.STRING,
                description:
                  'One of: single_fact, symptom_paraphrase, discontiguous_multi_fact, out_of_domain',
              },
              inDomain: {
                type: Type.BOOLEAN,
                description: 'True if relevant to Atlas CloudOps/SRE runbooks, false if clearly out-of-domain',
              },
              subQueries: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '1 to 3 targeted retrieval sub-queries',
              },
              keywords: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Up to 6 technical search keywords or error codes',
              },
              reasoning: {
                type: Type.STRING,
                description: 'One short sentence explaining the query plan',
              },
            },
            required: ['complexity', 'inDomain', 'subQueries', 'keywords', 'reasoning'],
          },
        },
      })
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<QueryAnalysisResult>;
    const validComplexities = new Set<QueryComplexity>([
      'single_fact',
      'symptom_paraphrase',
      'discontiguous_multi_fact',
      'out_of_domain',
    ]);
    const complexity = validComplexities.has(parsed.complexity as QueryComplexity)
      ? (parsed.complexity as QueryComplexity)
      : 'single_fact';

    const subQueries =
      Array.isArray(parsed.subQueries) && parsed.subQueries.length > 0
        ? parsed.subQueries.filter((s) => typeof s === 'string' && s.trim()).slice(0, 3)
        : [userQuery];

    const keywords =
      Array.isArray(parsed.keywords)
        ? parsed.keywords.filter((k) => typeof k === 'string' && k.trim()).slice(0, 6)
        : [];

    return {
      complexity,
      inDomain: parsed.inDomain !== false,
      subQueries,
      keywords,
      reasoning: parsed.reasoning || 'Query analyzed for multi-aspect retrieval.',
    };
  }

  buildRagPrompt(
    userQuery: string,
    retrievedChunks: SearchResult[],
    outOfDomainBlocked = false
  ): string {
    if (outOfDomainBlocked || retrievedChunks.length === 0) {
      return [
        'Retrieved Runbook Context:',
        outOfDomainBlocked
          ? '(Abstention Guardrail Activated: Query appears outside the Atlas internal runbook corpus; no relevant documents met grounding thresholds.)'
          : '(No matching runbook chunks met the similarity threshold.)',
        '',
        `User Question: ${userQuery}`,
      ].join('\n');
    }

    const formattedContext = retrievedChunks
      .map((item, idx) => {
        const c = item.chunk;
        const scoreParts = [`Score: ${item.score.toFixed(4)}`];
        if (item.denseScore !== undefined) scoreParts.push(`Dense: ${item.denseScore.toFixed(3)}`);
        if (item.bm25Score !== undefined && item.bm25Score > 0) {
          scoreParts.push(`BM25: ${item.bm25Score.toFixed(2)}`);
        }
        return [
          `--- Context Chunk ${idx + 1} | Source: [${c.docId}] | ${scoreParts.join(' | ')} | Service: ${c.service} | Severity: ${c.severity} | Owner: ${c.owner} ---`,
          c.text,
        ].join('\n');
      })
      .join('\n\n');

    return [
      'Retrieved Runbook Context:',
      formattedContext,
      '',
      `User Question: ${userQuery}`,
    ].join('\n');
  }

  async askWithRagContext(
    userQuery: string,
    retrievedChunks: SearchResult[],
    outOfDomainBlocked = false
  ): Promise<{ answer: string; assembledPrompt: string }> {
    const assembledPrompt = this.buildRagPrompt(userQuery, retrievedChunks, outOfDomainBlocked);

    const response = await this.generateWithFallback({
      contents: assembledPrompt,
      config: {
        systemInstruction: [
          'You are Atlas SRE Copilot, an internal incident-response assistant.',
          'Answer the user question using ONLY the provided Retrieved Runbook Context.',
          'Cite source document IDs inline using square brackets like [RB-001] or [PM-2026-04] whenever you reference a command, threshold, Slack channel, error code, or policy.',
          'Preserve exact CLI commands, SQL snippets, cluster names, and error codes verbatim in code blocks or inline backticks.',
          'If the retrieved context is empty or states the query is outside the corpus, clearly inform the user that no matching Atlas runbook exists rather than guessing or inventing procedures.',
        ].join(' '),
      },
    });

    return {
      answer: (response.text ?? '').trim(),
      assembledPrompt,
    };
  }

  async generateSyntheticRunbook(topic: string, nextId: string): Promise<SourceDocument> {
    const response = await this.generateWithFallback({
      contents: `Generate a realistic, well-annotated internal CloudOps/SRE incident runbook for Atlas Cloud Platform on the topic: "${topic}". Include concrete synthetic internal error codes, Kubernetes or CLI commands, numeric SLA thresholds, and an escalation Slack channel.`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING, description: 'Clear runbook title' },
            service: {
              type: Type.STRING,
              description: 'Kebab-case service identifier, e.g. payment-gateway',
            },
            severity: {
              type: Type.STRING,
              description: 'One of SEV-1, SEV-2, SEV-3, STANDARD',
            },
            owner: {
              type: Type.STRING,
              description: 'Team name, oncall handle, and Slack channel',
            },
            tags: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: '3 to 5 concise lowercase keywords',
            },
            content: {
              type: Type.STRING,
              description:
                'Detailed Markdown runbook with ## Symptom, ## Diagnostics, and ## Mitigation sections',
            },
          },
          required: ['title', 'service', 'severity', 'owner', 'tags', 'content'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<SourceDocument>;
    const validSeverities = new Set(['SEV-1', 'SEV-2', 'SEV-3', 'STANDARD']);
    const severity = validSeverities.has(String(parsed.severity))
      ? (parsed.severity as SourceDocument['severity'])
      : 'SEV-2';

    return {
      id: nextId,
      title: parsed.title || `Incident Runbook: ${topic}`,
      service: parsed.service || 'platform-core',
      severity,
      owner: parsed.owner || 'Platform SRE (@platform-oncall · #ops-triage)',
      tags: Array.isArray(parsed.tags) && parsed.tags.length > 0 ? parsed.tags : ['sre', 'runbook'],
      lastUpdated: new Date().toISOString().slice(0, 10),
      content: parsed.content || `## Overview\nOperational procedure for ${topic}.`,
    };
  }
}

export const llmClient = new LlmClient();
