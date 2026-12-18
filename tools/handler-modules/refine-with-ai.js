/**
 * @zettly-code DWF-REFINE-ID-001
 * @purpose Accept either the canonical workflowTaskId or the linked Zettly Todo number shown by get_workflow_status, so refinement can be invoked from a status response.
 */
import { textResponse } from './shared.js';
import { validatePlanSteps, normalizePlan, createPlan } from './plan.js';
import { normalizeDodEntries, nextItemId } from './dod.js';
import { normalizeTaskContext, mergeTaskContext, renderTaskContext } from '../../src/task-context.js';

const MAX_CONTEXT = 8000;

// How many revisions are kept per task. Each entry holds the description, the
// new context, the plan and the definition of done, so a large cap would grow
// the state file without bound. Ten revisions covers a real working session.
const MAX_HISTORY = 10;

const BUG_CONTEXT_LABELS = ['symptom', 'reproduction', 'observed', 'expected', 'evidence', 'constraints'];

function bugContextFromNewContext(newContext) {
  const sections = {};
  let current = null;
  for (const line of String(newContext || '').split(/\r?\n/)) {
    const match = line.match(/^\s*(symptom|reproduction(?: steps)?|observed(?: behavior)?|expected(?: behavior)?|evidence|constraints)\s*[:\-]\s*(.*)$/i);
    if (match) {
      const label = match[1].toLowerCase().replace(/ steps$/, '').replace(/ behavior$/, '');
      current = label;
      sections[label] = sections[label] ? `${sections[label]}\n${match[2]}` : match[2];
    } else if (current && line.trim()) {
      sections[current] = `${sections[current]}\n${line}`;
    }
  }
  if (BUG_CONTEXT_LABELS.some(label => !sections[label]?.trim())) return null;
  return validatedBugContext({
    symptom: sections.symptom,
    reproduction: sections.reproduction.split(/\r?\n|;\s+|,\s+(?=(?:then|apply|create|open)\b)| -> | then /i).map(step => step.trim()).filter(Boolean),
    observed: sections.observed,
    expected: sections.expected,
    evidence: sections.evidence,
    constraints: sections.constraints,
  });
}
/**

 * @zettly-code DWF-TASK-CONTEXT-019

 * @purpose Validate structured bug investigation context before refinement.

 */


function validatedBugContext(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const fields = ['symptom', 'observed', 'expected', 'evidence', 'constraints'];
  if (fields.some(key => typeof value[key] !== 'string' || value[key].trim().length < 10 || value[key].length > 1000)) return null;
  if (!Array.isArray(value.reproduction) || value.reproduction.length < 1 || value.reproduction.length > 10 ||
      value.reproduction.some(step => typeof step !== 'string' || step.trim().length < 5 || step.length > 300)) return null;
  return {
    symptom: value.symptom.trim(),
    reproduction: value.reproduction.map(step => step.trim()),
    observed: value.observed.trim(), expected: value.expected.trim(),
    evidence: value.evidence.trim(), constraints: value.constraints.trim(),
  };
}

/**
 * @zettly-code DWF-TASK-CONTEXT-011
 * @purpose Merge refined structured context into the canonical task and its Zettly Todo.
 */
export async function handleRefineWithAi(args, workflowState) {
  const state = workflowState?.state;
  if (!state || state.currentPhase === 'idle' || !state.workflowTaskId) {
    return { ...textResponse('Start a canonical task before refining it.'), isError: true };
  }
  const todoId = Number.isSafeInteger(state.zettly?.todoId) ? String(state.zettly.todoId) : '';
  const suppliedId = String(args.taskId ?? '');
  if (suppliedId !== state.workflowTaskId && (!todoId || suppliedId !== todoId)) {
    return { ...textResponse('Task identity changed. Pass the canonical workflowTaskId or the Zettly Todo number shown by get_workflow_status.'), isError: true };
  }
  const description = typeof args.description === 'string' ? args.description.trim() : '';
  const newContext = typeof args.newContext === 'string' ? args.newContext.trim() : '';
  const plan = validatePlanSteps(args.plan);
  const dod = normalizeDodEntries(args.definitionOfDone);
  if (description.length < 20 || description.length > 2000 || newContext.length < 10 || newContext.length > 4000 || !plan.ok || !dod.ok) {
    return { ...textResponse(`Provide a complete revised description, new context, plan, and definition of done. ${plan.error || dod.error || ''}`), isError: true };
  }
  let bugContext = args.bugContext === undefined ? null : validatedBugContext(args.bugContext);
  if (!bugContext && args.bugContext === undefined) {
    bugContext = bugContextFromNewContext(newContext);
  }
  if ((state.taskType === 'bugfix' || args.bugContext !== undefined) && !bugContext) {
    return { ...textResponse('Bugfix refinement requires symptom, reproduction steps, observed and expected behavior, evidence, and constraints.'), isError: true };
  }
  const contextUpdate = normalizeTaskContext(args.context);
  if (!contextUpdate.ok) {
    return { ...textResponse(contextUpdate.error), isError: true };
  }
  const mergedTaskContext = mergeTaskContext(state.taskContext || null, contextUpdate.context);
  if (!mergedTaskContext.ok) {
    return { ...textResponse(mergedTaskContext.error), isError: true };
  }

  const oldPlan = normalizePlan(state.plan);
  const doneSteps = new Map(oldPlan.filter(item => item.status === 'done').map(item => [item.text.toLowerCase(), item]));
  const revisedPlan = createPlan(plan.items).map(item => {
    const previous = doneSteps.get(item.text.toLowerCase());
    return previous ? { ...item, status: 'done', updatedAt: previous.updatedAt } : item;
  });
  const oldDod = Array.isArray(state.definitionOfDone) ? state.definitionOfDone : [];
  const previous = state.refinement || {};
  const sameContext = previous.lastContext === newContext;
  if (sameContext && state.taskDescription === description &&
      renderTaskContext(state.taskContext || null) === renderTaskContext(mergedTaskContext.context) &&
      oldPlan.map(item => item.text).join('\n') === plan.items.join('\n') &&
      oldDod.map(item => item.text).join('\n') === dod.entries.map((entry) => entry.text).join('\n') &&
      JSON.stringify(previous.bugContext || null) === JSON.stringify(bugContext)) {
    return textResponse(`Refinement revision ${previous.revision} is already saved for canonical task ${state.workflowTaskId}.`);
  }
  const byText = new Map(oldDod.map(item => [item.text.toLowerCase(), item]));
  const dodTexts = dod.entries.map((entry) => entry.text);
  const proven = oldDod.filter(item => item.status === 'done' || item.status === 'waived');
  if (proven.some(item => !dodTexts.some((text) => text.toLowerCase() === item.text.toLowerCase()))) {
    return { ...textResponse('The revised definition of done must retain every proven or waived item and its evidence.'), isError: true };
  }
  const revisedDod = [];
  for (const entry of dod.entries) {
    const old = byText.get(entry.text.toLowerCase());
    if (!old) {
      revisedDod.push({
        id: nextItemId([...oldDod, ...revisedDod]), text: entry.text, status: 'open', evidence: '',
        waivedReason: '', deferredUntil: entry.deferredUntil, revision: Number(state.dodRevision) || 0,
        updatedAt: new Date().toISOString(),
      });
      continue;
    }
    if (old.status === 'open' && old.deferredUntil !== entry.deferredUntil) {
      revisedDod.push({ ...old, deferredUntil: entry.deferredUntil, updatedAt: new Date().toISOString() });
      continue;
    }
    revisedDod.push(old);
  }
  const context = [previous.context, sameContext ? '' : newContext].filter(Boolean).join('\n');
  if (context.length > MAX_CONTEXT) {
    return { ...textResponse('Combined refinement context exceeds 8,000 characters. Summarize earlier context before retrying.'), isError: true };
  }
  const originalDescription = previous.previousDescription || state.taskDescription;

  // Every revision is kept, not just the last one. The monitor is supposed to
  // answer "what did the AI actually do in this session", and a single
  // overwritten `refinement` object cannot answer that: the earlier reasoning
  // is gone the moment the next revision lands.
  const revision = (Number(previous.revision) || 0) + 1;
  const history = Array.isArray(previous.history) ? previous.history.slice(-(MAX_HISTORY - 1)) : [];
  history.push({
    revision,
    at: new Date().toISOString(),
    description,
    newContext,
    plan: plan.items,
    definitionOfDone: dodTexts,
    ...(bugContext ? {bugContext} : {}),
    ...(mergedTaskContext.context ? {taskContext: mergedTaskContext.context} : {}),
  });

  const before = {
    taskDescription: state.taskDescription,
    plan: state.plan,
    definitionOfDone: state.definitionOfDone,
    refinement: state.refinement,
    taskContext: state.taskContext,
    readyCheckCompleted: state.readyCheckCompleted,
    readyToCommit: state.readyToCommit,
  };
  state.taskDescription = description;
  state.plan = revisedPlan;
  state.definitionOfDone = revisedDod;
  state.taskContext = mergedTaskContext.context;
  state.refinement = {
    previousDescription: originalDescription,
    context,
    lastContext: newContext,
    ...(bugContext ? { bugContext } : {}),
    revision,
    history,
    updatedAt: new Date().toISOString(),
  };
  state.readyCheckCompleted = false;
  state.readyToCommit = false;
  try {
    const saved = await workflowState.save();
    if (saved?.verified === false) throw new Error('Refined task state was not verified.');
  } catch (error) {
    if (state.workflowTaskId === args.taskId) {
      for (const [key, value] of Object.entries(before)) {
        if (value === undefined) delete state[key];
        else state[key] = value;
      }
    }
    throw error;
  }
  const investigation = bugContext ? `\nBug investigation:\nSymptom: ${bugContext.symptom}\nReproduction: ${bugContext.reproduction.join(' -> ')}\nObserved: ${bugContext.observed}\nExpected: ${bugContext.expected}\nEvidence: ${bugContext.evidence}\nConstraints: ${bugContext.constraints}` : '';
  const renderedTaskContext = renderTaskContext(mergedTaskContext.context);
  return textResponse(`Refined canonical task ${state.workflowTaskId} (revision ${state.refinement.revision}).\nDescription: ${description}\nPrior description: ${originalDescription}\nContext: ${context}${investigation}${renderedTaskContext ? `\nTask context:\n${renderedTaskContext}` : ''}\nPlan:\n${revisedPlan.map(item => `- [${item.status === 'done' ? 'x' : ' '}] ${item.text}`).join('\n')}\nDefinition of done:\n${revisedDod.map(item => `- [${item.status === 'done' ? 'x' : ' '}] ${item.text}`).join('\n')}\nNext: follow the revised plan and preserve the linked Todo #${state.zettly?.todoId || 'pending'}.`);
}
